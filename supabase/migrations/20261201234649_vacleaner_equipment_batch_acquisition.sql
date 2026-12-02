create function public.vacleaner_admin_record_acquisitions(
 p_units uuid[], p_resource_code text, p_create_unit boolean,
 p_physical_model text, p_cost integer, p_date date, p_vendor text,
 p_note text, p_actor_id uuid
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 v_id uuid;
 v_result jsonb;
 v_results jsonb := '[]'::jsonb;
 v_model text;
begin
 if p_units is null or cardinality(p_units) not between 1 and 20
 or array_position(p_units,null::uuid) is not null
 or (select count(distinct x) from unnest(p_units) x)<>cardinality(p_units)
 or p_create_unit is null or (not p_create_unit and cardinality(p_units)<>1)
 or p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id)
 or p_physical_model is null
 or not coalesce((p_resource_code='puzzi' and p_physical_model='Kärcher Puzzi 8/1')
 or (p_resource_code='sc2' and p_physical_model='Kärcher SC 2 Deluxe')
 or (p_resource_code='abir' and p_physical_model='ABIR WD8')
 or (p_resource_code='jimmy' and p_physical_model in ('Jimmy JV35','BX 7 Pro')),false)
 then raise exception 'invalid_acquisition'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 foreach v_id in array p_units loop
  select physical_model into v_model from public.vacleaner_equipment_units where id=v_id for update;
  if found and v_model is not null and v_model<>p_physical_model then raise exception 'acquisition_conflict'; end if;
  v_result:=public.vacleaner_admin_record_acquisition(v_id,p_resource_code,p_create_unit,p_cost,p_date,p_vendor,p_note,p_actor_id);
  update public.vacleaner_equipment_units set physical_model=p_physical_model,updated_at=now()
   where id=v_id and physical_model is null;
  v_results:=v_results||jsonb_build_array(v_result);
 end loop;
 return jsonb_build_object('units',v_results,'quantity',cardinality(p_units),'total',cardinality(p_units)::bigint*p_cost);
end;
$$;
revoke all on function public.vacleaner_admin_record_acquisitions(uuid[],text,boolean,text,integer,date,text,text,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_record_acquisitions(uuid[],text,boolean,text,integer,date,text,text,uuid) to service_role;
