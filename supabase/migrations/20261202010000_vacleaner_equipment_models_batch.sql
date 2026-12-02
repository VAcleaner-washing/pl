-- Physical identity is separate from the rental resource. Preserve existing tariffs,
-- inventory capacity, historical reservations and linked-expense protections.
begin;
alter table public.vacleaner_equipment_units
  add column if not exists physical_model text;
alter table public.vacleaner_equipment_units
  add constraint vacleaner_equipment_model_resource_check check (physical_model is null or
    (resource_code='puzzi' and physical_model='Kärcher Puzzi 8/1') or
    (resource_code='sc2' and physical_model='Kärcher SC 2 Deluxe') or
    (resource_code='abir' and physical_model='ABIR WD8') or
    (resource_code='jimmy' and physical_model in ('Jimmy JV35','BX 7 Pro')));
comment on column public.vacleaner_equipment_units.physical_model is
  'Physical model; resource_code remains the interchangeable rental pool.';
update public.vacleaner_equipment_units set physical_model=case resource_code
  when 'puzzi' then 'Kärcher Puzzi 8/1' when 'sc2' then 'Kärcher SC 2 Deluxe'
  when 'abir' then 'ABIR WD8' end
where resource_code in ('puzzi','sc2','abir') and physical_model is null;

create function public.vacleaner_admin_record_acquisition_batch(
 p_unit_ids uuid[], p_resource_code text, p_physical_model text,
 p_create_unit boolean, p_cost integer, p_date date,
 p_vendor text, p_note text, p_actor_id uuid
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 v_id uuid;
 v_existing public.vacleaner_equipment_units%rowtype;
 v_result jsonb;
 v_results jsonb := '[]'::jsonb;
 v_changed integer := 0;
begin
 if p_unit_ids is null or cardinality(p_unit_ids) not between 1 and 20
   or array_ndims(p_unit_ids)<>1
   or array_position(p_unit_ids,null::uuid) is not null
   or (select count(distinct x) from unnest(p_unit_ids) x)<>cardinality(p_unit_ids)
   or p_create_unit is null or (not p_create_unit and cardinality(p_unit_ids)<>1)
   or p_physical_model is null or p_resource_code is null
   or not ((p_resource_code='puzzi' and p_physical_model='Kärcher Puzzi 8/1')
     or (p_resource_code='sc2' and p_physical_model='Kärcher SC 2 Deluxe')
     or (p_resource_code='abir' and p_physical_model='ABIR WD8')
     or (p_resource_code='jimmy' and p_physical_model in ('Jimmy JV35','BX 7 Pro')))
 then raise exception 'invalid_acquisition'; end if;
 if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id)
 then raise exception 'forbidden'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 foreach v_id in array p_unit_ids loop
   select * into v_existing from public.vacleaner_equipment_units where id=v_id for update;
   if found and v_existing.physical_model is not null
     and v_existing.physical_model<>p_physical_model then raise exception 'acquisition_conflict'; end if;
   v_result:=public.vacleaner_admin_record_acquisition(v_id,p_resource_code,p_create_unit,p_cost,p_date,p_vendor,p_note,p_actor_id);
   update public.vacleaner_equipment_units set physical_model=p_physical_model,updated_at=now()
     where id=v_id and physical_model is null;
   if (v_result->>'changed')::boolean then v_changed:=v_changed+1; end if;
   v_results:=v_results||jsonb_build_array(v_result);
 end loop;
 return jsonb_build_object('changed',v_changed>0,'createdPurchases',v_changed,
   'quantity',cardinality(p_unit_ids),'total',p_cost::bigint*cardinality(p_unit_ids),'units',v_results);
end;
$$;
revoke all on function public.vacleaner_admin_record_acquisition_batch(uuid[],text,text,boolean,integer,date,text,text,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_record_acquisition_batch(uuid[],text,text,boolean,integer,date,text,text,uuid) to service_role;
commit;
