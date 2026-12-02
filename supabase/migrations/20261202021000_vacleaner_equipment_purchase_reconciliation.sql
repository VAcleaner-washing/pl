begin;
-- Historical owner-confirmed estimates and purchases missing a verified expense/date.
-- The physical-unit cost is not a new financial expense.
alter table public.vacleaner_equipment_units drop constraint vacleaner_equipment_units_purchase_source_check;
alter table public.vacleaner_equipment_units add constraint vacleaner_equipment_units_purchase_source_check
 check (purchase_source in ('legacy_baseline','recorded_purchase','pending_reconciliation'));
alter table public.vacleaner_equipment_unit_events drop constraint vacleaner_equipment_unit_events_action_check;
alter table public.vacleaner_equipment_unit_events add constraint vacleaner_equipment_unit_events_action_check
 check (action in ('import','create','status_change','acquisition_reconciled','acquisition_estimated','acquisition_recorded','note_updated','repair_recorded'));

-- Set the owner-confirmed per-unit cost without fabricating an expense or date.
-- This is an explicit maintenance operation; the SQL owner may execute with
-- no human actor (recorded as database maintenance); a service-role call must
-- provide a valid admin actor. The session role cannot be impersonated by JWT.
create function public.vacleaner_admin_set_purchase_estimate(
 p_unit_id uuid,p_model text,p_cost integer,p_source text,p_actor_id uuid
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare u public.vacleaner_equipment_units%rowtype;
begin
 if p_actor_id is null then
   if current_user<>'postgres' then raise exception 'forbidden'; end if;
 elsif not exists(select 1 from public.admin_users where user_id=p_actor_id) then raise exception 'forbidden';
 end if;
 if p_unit_id is null or p_model is null or p_cost is null or p_cost not between 1 and 10000000
   or p_source is null or p_source not in ('legacy_baseline','pending_reconciliation')
 then raise exception 'invalid_acquisition'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 select * into u from public.vacleaner_equipment_units where id=p_unit_id for update;
 if not found then raise exception 'equipment_unit_not_found'; end if;
 if not ((u.resource_code='puzzi' and p_model='Kärcher Puzzi 8/1') or
 (u.resource_code='sc2' and p_model='Kärcher SC 2 Deluxe') or
 (u.resource_code='abir' and p_model='ABIR WD8') or
 (u.resource_code='jimmy' and p_model in ('BX 7 Pro','Jimmy JV35')))
 or (u.physical_model is not null and u.physical_model<>p_model)
 then raise exception 'acquisition_conflict'; end if;
 if exists(select 1 from public.vacleaner_expenses where equipment_unit_id=u.id and archived_at is null)
 then raise exception 'acquisition_conflict'; end if;
 if u.purchase_source=p_source and u.purchase_cost=p_cost and u.physical_model=p_model and u.purchased_on is null
 then return jsonb_build_object('changed',false,'unitId',u.id); end if;
 if u.purchase_source is not null or u.purchase_cost is not null or u.purchased_on is not null
 then raise exception 'acquisition_conflict'; end if;
 update public.vacleaner_equipment_units set physical_model=p_model,purchase_cost=p_cost,
   purchase_source=p_source,updated_at=now() where id=u.id;
 insert into public.vacleaner_equipment_unit_events(unit_id,action,from_status,to_status,actor_id,note)
 values(u.id,'acquisition_estimated',u.status,u.status,p_actor_id,
 jsonb_build_object('purchaseCost',p_cost,'source',p_source,'model',p_model,'actorSource',case when p_actor_id is null then 'database_maintenance' else 'admin' end)::text);
 return jsonb_build_object('changed',true,'unitId',u.id);
end;
$$;
revoke all on function public.vacleaner_admin_set_purchase_estimate(uuid,text,integer,text,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_set_purchase_estimate(uuid,text,integer,text,uuid) to service_role;

create or replace function public.vacleaner_admin_record_acquisition(
 p_unit_id uuid, p_resource_code text, p_create_unit boolean,
 p_cost integer, p_date date, p_vendor text, p_note text, p_actor_id uuid
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 u public.vacleaner_equipment_units%rowtype;
 e public.vacleaner_expenses%rowtype;
begin
 if p_actor_id is null or p_unit_id is null or p_create_unit is null
 or p_resource_code is null or p_resource_code not in ('puzzi','sc2','jimmy','abir')
 or p_cost is null or p_cost not between 1 and 10000000
 or p_date is null or p_date > (now() at time zone 'Europe/Kyiv')::date then
 raise exception 'invalid_acquisition';
 end if;
 if not exists(select 1 from public.admin_users where user_id=p_actor_id) then
 raise exception 'forbidden';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 if not p_create_unit then lock table public.vacleaner_expenses in share row exclusive mode; end if;
 select * into u from public.vacleaner_equipment_units where id=p_unit_id for update;
 if found and p_create_unit and u.purchase_source is null then
   raise exception 'acquisition_requires_reconciliation';
 end if;
 if not found then
   if not p_create_unit then raise exception 'equipment_unit_not_found'; end if;
   perform public.vacleaner_admin_add_equipment_unit(p_resource_code,p_note,p_actor_id,p_unit_id);
   select * into strict u from public.vacleaner_equipment_units where id=p_unit_id for update;
 end if;
 if u.resource_code <> p_resource_code then raise exception 'invalid_acquisition'; end if;
 select * into e from public.vacleaner_expenses where equipment_unit_id=u.id and archived_at is null for update;
 if found then
   if e.amount=p_cost and e.spent_on=p_date and u.purchase_cost=p_cost
      and u.purchased_on=p_date and u.purchase_source='recorded_purchase'
      and coalesce(e.vendor,'')=left(btrim(coalesce(p_vendor,'')),120)
      and coalesce(e.note,'')=left(btrim(coalesce(p_note,'')),500) then
     return jsonb_build_object('changed',false,'unitId',u.id,'expenseId',e.id);
   end if;
   raise exception 'acquisition_conflict';
 end if;
 if u.purchase_source is not null or u.purchase_cost is not null then
   if p_create_unit or u.purchase_source not in ('legacy_baseline','pending_reconciliation')
      or u.purchase_cost is distinct from p_cost
      or (u.purchased_on is not null and u.purchased_on is distinct from p_date)
   then raise exception 'acquisition_requires_reconciliation'; end if;
 end if;
 -- Existing historical units must first link any matching existing financial
 -- record. A pending acquisition with no confirmed date is checked by amount
 -- even if an existing expense has a different date.
 if not p_create_unit and exists (
    select 1 from public.vacleaner_expenses
    where archived_at is null and equipment_unit_id is null
      and category='equipment' and cost_type='investment' and amount=p_cost
      and (spent_on=p_date or u.purchase_source='pending_reconciliation')
 ) then raise exception 'existing_expense_requires_reconciliation'; end if;
 insert into public.vacleaner_expenses(spent_on,amount,category,cost_type,vendor,note,created_by,updated_by,equipment_unit_id)
 values(p_date,p_cost,'equipment','investment',left(btrim(coalesce(p_vendor,'')),120),
 left(btrim(coalesce(p_note,'')),500),p_actor_id,p_actor_id,u.id) returning * into e;
 update public.vacleaner_equipment_units set purchase_cost=p_cost,purchased_on=p_date,
 purchase_source='recorded_purchase',updated_at=now() where id=u.id;
 insert into public.vacleaner_equipment_unit_events(unit_id,action,from_status,to_status,actor_id,note)
 values(u.id,'acquisition_recorded',u.status,u.status,p_actor_id,
   jsonb_build_object('expenseId',e.id,'purchaseCost',p_cost,'purchasedOn',p_date,'previousSource',u.purchase_source)::text);
 return jsonb_build_object('changed',true,'unitId',u.id,'expenseId',e.id);
end;
$$;

-- Associate a verified, existing expense instead of recording it a second time.
-- The existing guard permits only the precise link change and no other fields.
create function public.vacleaner_admin_link_equipment_purchase(
 p_unit_id uuid,p_expense_id uuid,p_model text,p_cost integer,p_date date,p_actor_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare u public.vacleaner_equipment_units%rowtype; e public.vacleaner_expenses%rowtype;
begin
 if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id) then raise exception 'forbidden'; end if;
 if p_unit_id is null or p_expense_id is null or p_model is null or p_cost is null or p_cost not between 1 and 10000000
 or p_date is null or p_date>(now() at time zone 'Europe/Kyiv')::date
 then raise exception 'invalid_acquisition'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 lock table public.vacleaner_expenses in share row exclusive mode;
 select * into u from public.vacleaner_equipment_units where id=p_unit_id for update;
 if not found then raise exception 'equipment_unit_not_found'; end if;
 select * into e from public.vacleaner_expenses where id=p_expense_id for update;
 if not found or e.archived_at is not null or e.category<>'equipment' or e.cost_type<>'investment'
   or e.amount is distinct from p_cost or e.spent_on is distinct from p_date
   or (u.physical_model is not null and u.physical_model<>p_model)
   or not ((u.resource_code='puzzi' and p_model='Kärcher Puzzi 8/1') or
      (u.resource_code='sc2' and p_model='Kärcher SC 2 Deluxe') or
      (u.resource_code='abir' and p_model='ABIR WD8') or
      (u.resource_code='jimmy' and p_model in ('BX 7 Pro','Jimmy JV35')))
 then raise exception 'reconciliation_conflict'; end if;
 if e.equipment_unit_id=u.id and u.purchase_source='recorded_purchase' and u.purchase_cost=p_cost
    and u.purchased_on=p_date and u.physical_model=p_model
 then return jsonb_build_object('changed',false,'unitId',u.id,'expenseId',e.id); end if;
 if e.equipment_unit_id is not null or u.purchase_source='recorded_purchase'
   or (u.purchase_cost is not null and u.purchase_cost<>p_cost)
   or (u.purchased_on is not null and u.purchased_on<>p_date)
   or exists(select 1 from public.vacleaner_expenses where equipment_unit_id=u.id and archived_at is null)
 then raise exception 'reconciliation_conflict'; end if;
 perform pg_catalog.set_config('vacleaner.equipment_reconcile_link',e.id::text||':none:'||u.id::text,true);
 update public.vacleaner_expenses set equipment_unit_id=u.id where id=e.id;
 perform pg_catalog.set_config('vacleaner.equipment_reconcile_link','',true);
 update public.vacleaner_equipment_units set physical_model=p_model,purchase_cost=p_cost,
   purchased_on=p_date,purchase_source='recorded_purchase',updated_at=now() where id=u.id;
 insert into public.vacleaner_equipment_unit_events(unit_id,action,from_status,to_status,actor_id,note)
 values(u.id,'acquisition_reconciled',u.status,u.status,p_actor_id,
 jsonb_build_object('linkedExpense',e.id,'oldCost',u.purchase_cost,'newCost',p_cost,'newDate',p_date,'previousSource',u.purchase_source)::text);
 return jsonb_build_object('changed',true,'unitId',u.id,'expenseId',e.id);
end;
$$;
revoke all on function public.vacleaner_admin_link_equipment_purchase(uuid,uuid,text,integer,date,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_link_equipment_purchase(uuid,uuid,text,integer,date,uuid) to service_role;

-- Note editing must not change status or availability; preserve previous note in audit.
create function public.vacleaner_admin_update_equipment_note(p_unit_id uuid,p_note text,p_actor_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare u public.vacleaner_equipment_units%rowtype; v_note text:=left(btrim(coalesce(p_note,'')),300);
begin
 if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id) then raise exception 'forbidden'; end if;
 select * into u from public.vacleaner_equipment_units where id=p_unit_id for update;
 if not found then raise exception 'equipment_unit_not_found'; end if;
 if u.note=v_note then return jsonb_build_object('changed',false,'unitId',u.id); end if;
 update public.vacleaner_equipment_units set note=v_note,updated_at=now() where id=u.id;
 insert into public.vacleaner_equipment_unit_events(unit_id,action,from_status,to_status,actor_id,note)
 values(u.id,'note_updated',u.status,u.status,p_actor_id,jsonb_build_object('oldNote',u.note,'newNote',v_note)::text);
 return jsonb_build_object('changed',true,'unitId',u.id);
end;
$$;
revoke all on function public.vacleaner_admin_update_equipment_note(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_update_equipment_note(uuid,text,uuid) to service_role;

commit;
