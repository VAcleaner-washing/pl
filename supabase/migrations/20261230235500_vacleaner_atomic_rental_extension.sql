-- Atomic extension of an issued booking. Keep the exact-time reservation
-- authority and its lock order, but commit date, agreed price increment,
-- extension history, and audit together. No direct client execution.
begin;
create or replace function public.vacleaner_extend_rental_atomic(
  p_booking_id uuid,
  p_expected_booking jsonb,
  p_return_date date,
  p_return_window text,
  p_end_at timestamptz,
  p_rental_days integer,
  p_new_base_amount integer,
  p_new_total_amount integer,
  p_next_extras jsonb,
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
  v_resources jsonb;
  v_old_extras jsonb;
  v_old_history jsonb;
  v_next_history jsonb;
  v_event jsonb;
  v_prior_audit bigint;
  v_keys text[] := array['return_time','base_before_discount','discount','manual_discount','rental_extensions','settlement'];
begin
  if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id) then
    raise exception 'forbidden';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
  select * into v_existing from public.vacleaner_bookings where id=p_booking_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  v_expected := pg_catalog.jsonb_populate_record(null::public.vacleaner_bookings,p_expected_booking);
  if v_expected.id is distinct from p_booking_id or
     to_jsonb(v_existing) is distinct from to_jsonb(v_expected) then
    raise exception 'extension_conflict';
  end if;
  if v_existing.status <> 'issued' then raise exception 'extension_only_for_issued'; end if;
  if p_return_date is null or p_return_window is null or p_return_window not in ('morning','evening')
     or p_end_at is null or p_end_at <= v_existing.end_at
     or (p_end_at at time zone 'UTC')::date <> p_return_date
     or p_rental_days is null or p_rental_days < v_existing.rental_days or p_rental_days > 14
     or p_new_base_amount is null or p_new_total_amount is null
     or p_new_base_amount < v_existing.base_amount or p_new_total_amount < v_existing.total_amount
     or p_new_total_amount-v_existing.total_amount <> p_new_base_amount-v_existing.base_amount
     or (p_rental_days=v_existing.rental_days and p_new_base_amount<>v_existing.base_amount) then
    raise exception 'extension_price_conflict';
  end if;

  -- The Edge may only add extension metadata; delivery, items, rewards,
  -- saved resources, and unrelated history remain exactly as issued.
  v_old_extras := coalesce(v_existing.extras,'{}'::jsonb);
  if p_next_extras is null or jsonb_typeof(p_next_extras)<>'object'
     or (v_old_extras-v_keys) is distinct from (p_next_extras-v_keys) then
    raise exception 'extension_price_conflict';
  end if;
  v_old_history := coalesce(v_old_extras->'rental_extensions','[]'::jsonb);
  v_next_history := p_next_extras->'rental_extensions';
  if jsonb_typeof(v_old_history) is distinct from 'array'
     or jsonb_typeof(v_next_history) is distinct from 'array'
     or jsonb_array_length(v_next_history)<>jsonb_array_length(v_old_history)+1
     or (v_next_history-(jsonb_array_length(v_next_history)-1)) is distinct from v_old_history then
    raise exception 'extension_history_conflict';
  end if;
  v_event := v_next_history->(jsonb_array_length(v_next_history)-1);
  if (v_event->>'old_base_amount')::integer is distinct from v_existing.base_amount
     or (v_event->>'new_base_amount')::integer is distinct from p_new_base_amount
     or (v_event->>'added_rental_amount')::integer is distinct from p_new_base_amount-v_existing.base_amount
     or (v_event->>'old_total_amount')::integer is distinct from v_existing.total_amount
     or (v_event->>'new_total_amount')::integer is distinct from p_new_total_amount
     or (v_event->>'old_return_date')::date is distinct from v_existing.return_date
     or v_event->>'old_return_time' is distinct from to_char(v_existing.end_at at time zone 'UTC','HH24:MI')
     or v_event->>'old_return_window' is distinct from v_existing.return_window
     or (v_event->>'new_return_date')::date is distinct from p_return_date
     or v_event->>'new_return_window' is distinct from p_return_window
     or v_event->>'new_return_time' is distinct from to_char(p_end_at at time zone 'UTC','HH24:MI')
     or p_next_extras->>'return_time' is distinct from to_char(p_end_at at time zone 'UTC','HH24:MI')
     or (v_event->>'deposit_amount_preserved')::integer is distinct from v_existing.deposit_amount
     or (v_event->>'deposit_paid_preserved')::boolean is distinct from v_existing.deposit_paid then
    raise exception 'extension_history_conflict';
  end if;

  -- Use the actual reserved equipment from the original booking, never a
  -- catalog which the owner may have edited since issue. This transaction
  -- takes the established reservation advisory lock before the booking row.
  select jsonb_agg(jsonb_build_object('resource_code',resource_code,'quantity',quantity) order by resource_code)
    into v_resources from (
      select resource_code,sum(quantity)::integer as quantity
        from public.vacleaner_booking_resources where booking_id=p_booking_id
        group by resource_code
    ) r;
  if v_resources is null then raise exception 'invalid_resources'; end if;
  select coalesce(max(id),0) into v_prior_audit from public.vacleaner_booking_audit where booking_id=p_booking_id;

  v_saved := public.vacleaner_apply_reservation(
    p_booking_id,v_existing.start_date,p_return_date,v_existing.pickup_window,
    p_return_window,v_existing.start_at,p_end_at,p_rental_days,v_resources,'issued',null
  );
  -- Any failure here (including the AFTER audit trigger or audit actor
  -- update) rolls the earlier reservation and all resource changes back.
  update public.vacleaner_bookings set
    extras=p_next_extras,base_amount=p_new_base_amount,total_amount=p_new_total_amount,
    issued_at=v_existing.issued_at,updated_at=clock_timestamp()
    where id=p_booking_id returning * into v_saved;
  update public.vacleaner_booking_audit set actor_id=p_actor_id,source='edge:extend_rental'
    where booking_id=p_booking_id and id>v_prior_audit and actor_id is null;
  return v_saved;
end;
$function$;
revoke all on function public.vacleaner_extend_rental_atomic(uuid,jsonb,date,text,timestamptz,integer,integer,integer,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_extend_rental_atomic(uuid,jsonb,date,text,timestamptz,integer,integer,integer,jsonb,uuid) to service_role;
commit;
