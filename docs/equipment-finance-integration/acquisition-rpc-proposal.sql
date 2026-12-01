-- REVIEW ONLY. Depends on schema-proposal.sql; not deployed.
begin;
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
-- Release blockers: verify expense defaults and triggers, existing expense reconciliation,
-- linked expense edit/archive protection, retry payload semantics, staging transaction
-- rollback and concurrency tests, API authorization and old-client compatibility.
rollback;
