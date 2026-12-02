begin;
CREATE OR REPLACE FUNCTION public.vacleaner_guard_linked_equipment_expense()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- Only the postgres-owned, service-role-only reconciliation RPC may change
  -- the exact association it has validated. Ordinary callers, including
  -- service_role directly, cannot unlock this with a custom setting.
  if tg_op='UPDATE' and current_user='postgres'
    and new.equipment_unit_id is not null
    and new.equipment_unit_id is distinct from old.equipment_unit_id
    and pg_catalog.current_setting('vacleaner.equipment_reconcile_link',true)
      = old.id::text || ':' || coalesce(old.equipment_unit_id::text,'none') || ':' || new.equipment_unit_id::text
    and (pg_catalog.to_jsonb(new)-'equipment_unit_id')=(pg_catalog.to_jsonb(old)-'equipment_unit_id')
  then return new; end if;
  -- Only the validated confirmation RPC may apply an exact persisted proposal.
  if tg_op='UPDATE' and current_user='postgres'
    and old.equipment_unit_id is not null and new.equipment_unit_id=old.equipment_unit_id
    and old.archived_at is null and old.category='equipment' and old.cost_type='investment'
    and pg_catalog.current_setting('vacleaner.equipment_confirmed_correction',true)
      = old.id::text||':'||old.equipment_unit_id::text||':'||new.amount::text||':'||new.spent_on::text||':'||new.updated_by::text
    and (pg_catalog.to_jsonb(new)-array['amount','spent_on','updated_by','updated_at'])=
        (pg_catalog.to_jsonb(old)-array['amount','spent_on','updated_by','updated_at'])
    and exists(select 1 from public.vacleaner_equipment_units u
      where u.id=old.equipment_unit_id and u.purchase_source='recorded_purchase'
      and u.purchase_metadata_proposal->>'cost'=new.amount::text
      and u.purchase_metadata_proposal->>'date'=new.spent_on::text)
  then return new; end if;
  if old.equipment_unit_id is not null then
    if tg_op='DELETE' then raise exception 'linked_acquisition_requires_correction'; end if;
    if new.equipment_unit_id is distinct from old.equipment_unit_id
      or new.amount is distinct from old.amount
      or new.spent_on is distinct from old.spent_on
      or new.category is distinct from old.category
      or new.cost_type is distinct from old.cost_type
      or new.archived_at is distinct from old.archived_at
      or new.archived_by is distinct from old.archived_by
      or new.vendor is distinct from old.vendor
      or new.note is distinct from old.note then
      raise exception 'linked_acquisition_requires_correction';
    end if;
  elsif tg_op='UPDATE' and new.equipment_unit_id is not null then
    raise exception 'existing_expense_requires_reconciliation';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$function$
;

create function public.vacleaner_admin_confirm_equipment_correction(
 p_unit_id uuid,p_model text,p_cost integer,p_date date,p_reason text,p_expected_updated_at timestamptz,p_actor_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare u public.vacleaner_equipment_units%rowtype; e public.vacleaner_expenses%rowtype;
 v_proposal jsonb; v_stamp timestamptz; v_reason text:=btrim(coalesce(p_reason,''));
begin
 if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id) then raise exception 'forbidden'; end if;
 if p_unit_id is null or p_model is null or p_cost is null or p_cost not between 1 and 10000000
 or p_date is null or p_date>(now() at time zone 'Europe/Kyiv')::date
 or p_expected_updated_at is null or length(v_reason) not between 1 and 300 then raise exception 'invalid_equipment_metadata'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 lock table public.vacleaner_expenses in share row exclusive mode;
 select * into u from public.vacleaner_equipment_units where id=p_unit_id for update;
 if not found then raise exception 'equipment_unit_not_found'; end if;
 if not ((u.resource_code='puzzi' and p_model='Kärcher Puzzi 8/1') or
 (u.resource_code='sc2' and p_model='Kärcher SC 2 Deluxe') or
 (u.resource_code='abir' and p_model='ABIR WD8') or
 (u.resource_code='jimmy' and p_model in ('Jimmy JV35','BX 7 Pro'))) then raise exception 'invalid_equipment_metadata'; end if;
 if u.purchase_source is distinct from 'recorded_purchase' or
 (select count(*) from public.vacleaner_expenses where equipment_unit_id=u.id and archived_at is null and category='equipment' and cost_type='investment')<>1
 then raise exception 'equipment_purchase_not_linked'; end if;
 select * into e from public.vacleaner_expenses where equipment_unit_id=u.id and archived_at is null and category='equipment' and cost_type='investment' for update;
 if e.amount is distinct from u.purchase_cost or e.spent_on is distinct from u.purchased_on then raise exception 'reconciliation_conflict'; end if;
 v_proposal:=jsonb_build_object('model',p_model,'cost',p_cost,'date',p_date,'reason',v_reason);
 if u.purchase_metadata_proposal is null and u.physical_model=p_model and u.purchase_cost=p_cost and u.purchased_on=p_date
 and exists(select 1 from public.vacleaner_equipment_unit_events ev where ev.unit_id=u.id and ev.action='metadata_updated'
 and ev.actor_id=p_actor_id and ev.note::jsonb->>'kind'='linked_purchase_confirmed'
 and ev.note::jsonb->'proposal'=v_proposal and ev.note::jsonb->>'proposalRevision'=p_expected_updated_at::text)
 then return jsonb_build_object('changed',false,'unitId',u.id,'expenseId',e.id); end if;
 if u.updated_at is distinct from p_expected_updated_at or u.purchase_metadata_proposal is distinct from v_proposal then raise exception 'equipment_metadata_stale'; end if;
 if (e.amount is distinct from p_cost or e.spent_on is distinct from p_date)
 and exists(select 1 from public.vacleaner_expenses x where x.id<>e.id and x.equipment_unit_id is null and x.archived_at is null
 and x.category='equipment' and x.cost_type='investment' and x.amount=p_cost and x.spent_on=p_date)
 then raise exception 'existing_expense_requires_reconciliation'; end if;
 v_stamp:=clock_timestamp();
 if e.amount is distinct from p_cost or e.spent_on is distinct from p_date then
 perform pg_catalog.set_config('vacleaner.equipment_confirmed_correction',e.id::text||':'||u.id::text||':'||p_cost::text||':'||p_date::text||':'||p_actor_id::text,true);
 update public.vacleaner_expenses set amount=p_cost,spent_on=p_date,updated_at=v_stamp,updated_by=p_actor_id where id=e.id;
 perform pg_catalog.set_config('vacleaner.equipment_confirmed_correction','',true);
 end if;
 update public.vacleaner_equipment_units set physical_model=p_model,purchase_cost=p_cost,purchased_on=p_date,
 purchase_metadata_proposal=null,updated_at=v_stamp where id=u.id;
 insert into public.vacleaner_equipment_unit_events(unit_id,action,from_status,to_status,actor_id,note)
 values(u.id,'metadata_updated',u.status,u.status,p_actor_id,jsonb_build_object('kind','linked_purchase_confirmed','expenseId',e.id,'oldModel',u.physical_model,'oldCost',e.amount,'oldDate',e.spent_on,
 'model',p_model,'newCost',p_cost,'newDate',p_date,'proposal',v_proposal,'proposalRevision',p_expected_updated_at::text,'reason',v_reason)::text);
 return jsonb_build_object('changed',true,'unitId',u.id,'expenseId',e.id);
end; $$;
revoke all on function public.vacleaner_admin_confirm_equipment_correction(uuid,text,integer,date,text,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_confirm_equipment_correction(uuid,text,integer,date,text,timestamptz,uuid) to service_role;

commit;
