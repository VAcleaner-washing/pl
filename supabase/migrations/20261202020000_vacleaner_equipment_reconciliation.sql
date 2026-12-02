begin;
-- Restricted repair of the two historical, mislinked purchases in the shared jimmy pool.
-- No new expense, inventory adjustment, or change of expense amount/date is allowed.
alter table public.vacleaner_equipment_unit_events drop constraint vacleaner_equipment_unit_events_action_check;
alter table public.vacleaner_equipment_unit_events add constraint vacleaner_equipment_unit_events_action_check
  check (action in ('import','create','status_change','acquisition_reconciled'));

create or replace function public.vacleaner_guard_linked_equipment_expense()
returns trigger language plpgsql security invoker set search_path='' as $$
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
$$;

create function public.vacleaner_admin_reconcile_jimmy_purchases(
 p_bx_unit uuid,p_retired_unit uuid,p_jimmy_expense uuid,p_bx_expense uuid,
 p_jimmy_cost integer,p_jimmy_date date,p_bx_cost integer,p_bx_date date,p_actor_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 b public.vacleaner_equipment_units%rowtype;
 j public.vacleaner_equipment_units%rowtype;
 je public.vacleaner_expenses%rowtype;
 be public.vacleaner_expenses%rowtype;
begin
 if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id) then raise exception 'forbidden'; end if;
 if p_bx_unit is null or p_retired_unit is null or p_bx_unit=p_retired_unit
   or p_jimmy_expense is null or p_bx_expense is null or p_jimmy_expense=p_bx_expense
   or p_jimmy_cost is null or p_jimmy_cost not between 1 and 10000000
   or p_bx_cost is null or p_bx_cost not between 1 and 10000000
   or p_jimmy_date is null or p_bx_date is null
   or p_jimmy_date>(now() at time zone 'Europe/Kyiv')::date or p_bx_date>(now() at time zone 'Europe/Kyiv')::date
 then raise exception 'invalid_reconciliation'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 -- Consistent row lock order; serializes concurrent corrections and purchases.
 perform 1 from public.vacleaner_equipment_units where id in (p_bx_unit,p_retired_unit) order by id for update;
 perform 1 from public.vacleaner_expenses where id in (p_jimmy_expense,p_bx_expense) order by id for update;
 select * into b from public.vacleaner_equipment_units where id=p_bx_unit;
 select * into j from public.vacleaner_equipment_units where id=p_retired_unit;
 select * into je from public.vacleaner_expenses where id=p_jimmy_expense;
 select * into be from public.vacleaner_expenses where id=p_bx_expense;
 if b.id is null or j.id is null or je.id is null or be.id is null
   or b.resource_code<>'jimmy' or j.resource_code<>'jimmy'
   or b.status<>'ready' or j.status<>'retired'
   or (b.physical_model is not null and b.physical_model<>'BX 7 Pro')
   or (j.physical_model is not null and j.physical_model<>'Jimmy JV35')
   or je.archived_at is not null or be.archived_at is not null
   or je.category<>'equipment' or be.category<>'equipment'
   or je.cost_type<>'investment' or be.cost_type<>'investment'
   or je.amount is distinct from p_jimmy_cost or be.amount is distinct from p_bx_cost
   or je.spent_on is distinct from p_jimmy_date or be.spent_on is distinct from p_bx_date
 then raise exception 'reconciliation_conflict'; end if;

 if je.equipment_unit_id=j.id and be.equipment_unit_id=b.id
   and b.physical_model='BX 7 Pro' and j.physical_model='Jimmy JV35'
   and b.purchase_source='recorded_purchase' and j.purchase_source='recorded_purchase'
   and b.purchase_cost=p_bx_cost and j.purchase_cost=p_jimmy_cost
   and b.purchased_on=p_bx_date and j.purchased_on=p_jimmy_date
 then return jsonb_build_object('changed',false,'bxUnitId',b.id,'jimmyUnitId',j.id); end if;

 if je.equipment_unit_id is distinct from b.id or be.equipment_unit_id is not null
   or b.purchase_source is distinct from 'recorded_purchase'
   or b.purchase_cost is distinct from p_jimmy_cost or b.purchased_on is distinct from p_jimmy_date
   or j.purchase_source is not null or j.purchase_cost is not null or j.purchased_on is not null
   or exists(select 1 from public.vacleaner_expenses where equipment_unit_id=j.id and archived_at is null)
 then raise exception 'reconciliation_conflict'; end if;

 perform pg_catalog.set_config('vacleaner.equipment_reconcile_link',je.id::text||':'||b.id::text||':'||j.id::text,true);
 update public.vacleaner_expenses set equipment_unit_id=j.id where id=je.id;
 perform pg_catalog.set_config('vacleaner.equipment_reconcile_link',be.id::text||':none:'||b.id::text,true);
 update public.vacleaner_expenses set equipment_unit_id=b.id where id=be.id;
 perform pg_catalog.set_config('vacleaner.equipment_reconcile_link','',true);

 update public.vacleaner_equipment_units set physical_model='BX 7 Pro',purchase_cost=p_bx_cost,
   purchased_on=p_bx_date,purchase_source='recorded_purchase',updated_at=now() where id=b.id;
 update public.vacleaner_equipment_units set physical_model='Jimmy JV35',purchase_cost=p_jimmy_cost,
   purchased_on=p_jimmy_date,purchase_source='recorded_purchase',updated_at=now() where id=j.id;
 insert into public.vacleaner_equipment_unit_events(unit_id,action,from_status,to_status,actor_id,note)
 values
 (b.id,'acquisition_reconciled',b.status,b.status,p_actor_id,jsonb_build_object('removedExpense',je.id,'linkedExpense',be.id,'oldCost',b.purchase_cost,'newCost',p_bx_cost,'oldDate',b.purchased_on,'newDate',p_bx_date,'model','BX 7 Pro')::text),
 (j.id,'acquisition_reconciled',j.status,j.status,p_actor_id,jsonb_build_object('linkedExpense',je.id,'previousUnit',b.id,'newCost',p_jimmy_cost,'newDate',p_jimmy_date,'model','Jimmy JV35')::text);
 return jsonb_build_object('changed',true,'bxUnitId',b.id,'jimmyUnitId',j.id);
end;
$$;
revoke all on function public.vacleaner_admin_reconcile_jimmy_purchases(uuid,uuid,uuid,uuid,integer,date,integer,date,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_reconcile_jimmy_purchases(uuid,uuid,uuid,uuid,integer,date,integer,date,uuid) to service_role;

commit;
