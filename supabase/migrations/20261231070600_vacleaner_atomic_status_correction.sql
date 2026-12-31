-- R7: correction status, reservation, money flags, referral rollback and
-- exact new audit attribution are one transaction. No public execution.
begin;
create function public.vacleaner_correct_status_atomic(
  p_booking_id uuid,
  p_expected_booking jsonb,
  p_target_status text,
  p_reason text,
  p_actor_id uuid
)
returns public.vacleaner_bookings
language plpgsql
security invoker
set search_path = ''
as $function$
declare
 v_existing public.vacleaner_bookings%rowtype;
 v_expected public.vacleaner_bookings%rowtype;
 v_saved public.vacleaner_bookings%rowtype;
 v_use public.vacleaner_referral_uses%rowtype;
 v_reward public.vacleaner_referral_rewards%rowtype;
 v_resources jsonb;
 v_extras jsonb;
 v_now timestamptz;
 v_prior_audit bigint;
 v_prepaid boolean;
 v_reopen boolean;
 v_reverse_issue boolean;
 v_unconfirm boolean;
 v_reason text := pg_catalog.left(pg_catalog.btrim(coalesce(p_reason,'')),240);
begin
 if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id) then
   raise exception 'forbidden';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 select * into v_existing from public.vacleaner_bookings where id=p_booking_id for update;
 if not found then raise exception 'booking_not_found'; end if;
 v_expected := pg_catalog.jsonb_populate_record(null::public.vacleaner_bookings,p_expected_booking);
 if v_expected.id is distinct from p_booking_id
    or to_jsonb(v_existing) is distinct from to_jsonb(v_expected) then
   raise exception 'booking_edit_conflict';
 end if;
 if not coalesce(
   (v_existing.status='waiting_payment' and p_target_status in ('pending','confirmed')) or
   (v_existing.status='confirmed' and p_target_status in ('pending','waiting_payment','issued')) or
   (v_existing.status='issued' and p_target_status='confirmed') or
   (v_existing.status='completed' and p_target_status='issued') or
   (v_existing.status='cancelled' and p_target_status in ('pending','waiting_payment','confirmed')),false
 ) then raise exception 'invalid_transition'; end if;
 v_extras:=coalesce(v_existing.extras,'{}'::jsonb);
 if v_extras#>>'{delivery,tariff_version}'='2' and v_extras#>'{delivery,quote_required}'='true'::jsonb
      and p_target_status<>'pending' then raise exception 'delivery_quote_required'; end if;
 v_prepaid:=v_existing.prepayment_paid is true or coalesce(v_extras#>'{prepayment_waiver,active}'='true'::jsonb,false);
 if p_target_status='confirmed' and not v_prepaid then raise exception 'prepayment_required'; end if;
 if p_target_status='issued' and (not v_prepaid or v_existing.deposit_paid is not true) then
   raise exception 'issue_payment_required';
 end if;
 if p_target_status in ('pending','waiting_payment') and v_existing.deposit_paid is true then
   raise exception 'deposit_already_received';
 end if;

 v_reopen:=v_existing.status='completed' and p_target_status='issued';
 v_reverse_issue:=v_existing.status='issued' and p_target_status='confirmed';
 v_unconfirm:=v_existing.status='confirmed' and p_target_status in ('pending','waiting_payment');
 if v_reopen then
   -- Lock the referral result before checking state. A competing claim either
   -- wins first and blocks correction or waits for the transaction to finish.
   select * into v_use from public.vacleaner_referral_uses where booking_id=p_booking_id for update;
   if v_use.id is not null and v_use.status='completed' then
     select * into v_reward from public.vacleaner_referral_rewards where source_booking_id=p_booking_id for update;
     if v_reward.id is not null and (v_reward.status='used' or v_reward.used_booking_id is not null) then
       raise exception 'referral_reward_already_used';
     end if;
   end if;
 end if;
 select jsonb_agg(jsonb_build_object('resource_code',resource_code,'quantity',quantity) order by resource_code)
   into v_resources from (
     select resource_code,sum(quantity)::integer as quantity
       from public.vacleaner_booking_resources where booking_id=p_booking_id and quantity>0
       group by resource_code
   ) r;
 if v_resources is null then raise exception 'inventory_missing'; end if;
 select coalesce(max(id),0) into v_prior_audit from public.vacleaner_booking_audit where booking_id=p_booking_id;
 v_now:=pg_catalog.clock_timestamp();
 v_saved:=public.vacleaner_apply_reservation(
   p_booking_id,v_existing.start_date,v_existing.return_date,v_existing.pickup_window,
   v_existing.return_window,v_existing.start_at,v_existing.end_at,v_existing.rental_days,
   v_resources,p_target_status,case when p_target_status='waiting_payment' then v_now+interval '2 hours' else null end
 );
 if v_existing.status='cancelled' then v_extras:=v_extras-'cancellation'; end if;
 if v_reopen then
   v_extras:=jsonb_set(v_extras,'{settlement}',
     (case when jsonb_typeof(v_extras->'settlement')='object' then v_extras->'settlement' else '{}'::jsonb end) ||
       jsonb_build_object('completed',false,'completed_at',null,'refund_paid',false,'due_paid',false,'corrected_from_completed',true));
 end if;

 -- Preserve actual received prepayment, including a waiver without money.
 -- The canonical reservation authority otherwise assigns paid=true on confirmed.
 -- Any failure (including audit/referral writes) rolls the reservation back.
 update public.vacleaner_bookings set
   extras=v_extras,
   updated_at=greatest(pg_catalog.clock_timestamp(),v_existing.updated_at+interval '1 millisecond'),
   confirmed_at=case when p_target_status in ('pending','waiting_payment') then null
                    when p_target_status='confirmed' then coalesce(v_existing.confirmed_at,v_now) else v_existing.confirmed_at end,
   issued_at=case when p_target_status in ('pending','waiting_payment','confirmed') then null
                 when p_target_status='issued' then coalesce(v_existing.issued_at,v_now) else v_existing.issued_at end,
   completed_at=null,
   prepayment_paid=case when v_unconfirm then false else v_existing.prepayment_paid end,
   prepayment_paid_at=case when v_unconfirm then null else v_existing.prepayment_paid_at end,
   deposit_paid=case when v_reverse_issue then false else v_existing.deposit_paid end,
   deposit_paid_at=case when v_reverse_issue then null else v_existing.deposit_paid_at end,
   deposit_returned=case when v_reverse_issue or v_reopen then false else v_existing.deposit_returned end,
   deposit_returned_at=case when v_reverse_issue or v_reopen then null else v_existing.deposit_returned_at end,
   return_payment_paid=case when v_reopen then false else v_existing.return_payment_paid end,
   return_payment_paid_at=case when v_reopen then null else v_existing.return_payment_paid_at end,
   admin_note=case when v_reason='' then v_existing.admin_note
      else pg_catalog.left(concat_ws(E'\n',nullif(pg_catalog.btrim(coalesce(v_existing.admin_note,'')),''),'Корекція статусу: '||v_reason),800) end
 where id=p_booking_id returning * into v_saved;
 if v_reopen and v_use.id is not null and v_use.status='completed' then
   update public.vacleaner_referral_uses set status='pending',completed_at=null,cancelled_at=null where id=v_use.id;
   if v_reward.id is not null then
     update public.vacleaner_referral_rewards set status='cancelled',used_booking_id=null,used_at=null,reminded_at=null,updated_at=v_now
       where id=v_reward.id;
   end if;
 end if;

 update public.vacleaner_booking_audit set actor_id=p_actor_id,source='edge:correct_status:'||v_existing.status||'_to_'||p_target_status
    where booking_id=p_booking_id and id>v_prior_audit and actor_id is null;
 return v_saved;
end;
$function$;
revoke all on function public.vacleaner_correct_status_atomic(uuid,jsonb,text,text,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_correct_status_atomic(uuid,jsonb,text,text,uuid) to service_role;
commit;
