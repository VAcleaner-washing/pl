-- Candidate: staging verification required before production deployment.
-- No historical backfill or changes to booking RPCs.
begin;
alter table public.vacleaner_equipment_units
  add column purchase_cost integer check (purchase_cost between 1 and 10000000),
  add column purchased_on date,
  add column purchase_source text check (purchase_source in ('legacy_baseline','recorded_purchase'));
alter table public.vacleaner_equipment_units
  add constraint vacleaner_unit_purchase_consistency check (
    (purchase_cost is null and purchase_source is null and purchased_on is null)
    or (purchase_cost is not null and purchase_source is not null
        and (purchase_source <> 'recorded_purchase' or purchased_on is not null))
  );
alter table public.vacleaner_expenses
  add column equipment_unit_id uuid references public.vacleaner_equipment_units(id) on delete restrict;
alter table public.vacleaner_expenses
  add constraint vacleaner_expense_equipment_link_check check (
    equipment_unit_id is null or (category = 'equipment' and cost_type = 'investment')
  );
create unique index vacleaner_expenses_active_unit_purchase_idx
  on public.vacleaner_expenses(equipment_unit_id)
  where equipment_unit_id is not null and archived_at is null;

create function public.vacleaner_admin_record_acquisition(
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
   raise exception 'acquisition_requires_reconciliation';
 end if;
 insert into public.vacleaner_expenses(spent_on,amount,category,cost_type,vendor,note,created_by,updated_by,equipment_unit_id)
 values(p_date,p_cost,'equipment','investment',left(btrim(coalesce(p_vendor,'')),120),
 left(btrim(coalesce(p_note,'')),500),p_actor_id,p_actor_id,u.id) returning * into e;
 update public.vacleaner_equipment_units set purchase_cost=p_cost,purchased_on=p_date,
 purchase_source='recorded_purchase',updated_at=now() where id=u.id;
 return jsonb_build_object('changed',true,'unitId',u.id,'expenseId',e.id);
end;
$$;
revoke all on function public.vacleaner_admin_record_acquisition(uuid,text,boolean,integer,date,text,text,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_record_acquisition(uuid,text,boolean,integer,date,text,text,uuid) to service_role;

create function public.vacleaner_guard_linked_equipment_expense()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
 if old.equipment_unit_id is not null then
   if tg_op = 'DELETE' then raise exception 'linked_acquisition_requires_correction'; end if;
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
 elsif tg_op = 'UPDATE' and new.equipment_unit_id is not null then
   raise exception 'existing_expense_requires_reconciliation';
 end if;
 if tg_op = 'DELETE' then return old; end if;
 return new;
end;
$$;
create trigger vacleaner_guard_linked_equipment_expense
before update or delete on public.vacleaner_expenses
for each row execute function public.vacleaner_guard_linked_equipment_expense();
commit;
