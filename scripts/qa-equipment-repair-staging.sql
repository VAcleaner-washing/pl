-- Run in a transaction and roll back all test fixtures.
do $test$
declare a uuid; u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); free_req uuid:=gen_random_uuid(); r jsonb; c int;
begin
 select user_id into a from public.admin_users limit 1;
 if a is null then raise exception 'QA requires staging admin'; end if;
 perform public.vacleaner_admin_record_acquisition_batch(array[u,v],'jimmy','Jimmy JV35',true,2900,'2026-06-17','QA','QA repair fleet',a);
 select capacity into c from public.vacleaner_inventory where resource_code='jimmy';
 r:=public.vacleaner_admin_start_equipment_repair(u,req,'QA motor',230,'2026-06-17','QA',a);
 if not (r->>'changed')::boolean then raise exception 'repair not changed'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>c-1 then raise exception 'repair capacity wrong'; end if;
 if not exists(select 1 from public.vacleaner_expenses where id=req and amount=230 and cost_type='operating' and category='repair' and equipment_unit_id is null) then raise exception 'repair expense wrong'; end if;
 if not exists(select 1 from public.vacleaner_equipment_units where id=u and status='repair' and purchase_cost=2900) then raise exception 'repair changed purchase'; end if;
 r:=public.vacleaner_admin_start_equipment_repair(u,req,'QA motor',230,'2026-06-17','QA',a);
 if (r->>'changed')::boolean or (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>c-1 then raise exception 'retry changed capacity'; end if;
 begin
   perform public.vacleaner_admin_start_equipment_repair(u,req,'QA motor',231,'2026-06-17','QA',a);
   raise exception 'expected conflict missing';
 exception when others then if sqlerrm<>'equipment_repair_conflict' then raise; end if; end;
 perform public.vacleaner_admin_start_equipment_repair(v,free_req,'QA inspection',null,null,'',a);
 if exists(select 1 from public.vacleaner_expenses where id=free_req) then raise exception 'invented repair expense'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>c-2 then raise exception 'free repair capacity wrong'; end if;
 perform public.vacleaner_admin_set_equipment_unit_status(u,'ready','QA returned',a);
 perform public.vacleaner_admin_set_equipment_unit_status(v,'retired','QA retired',a);
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>c-1 then raise exception 'return capacity wrong'; end if;
 begin
  perform public.vacleaner_admin_set_equipment_unit_status(v,'ready','QA forbidden restore',a);
  raise exception 'archive restored';
 exception when others then if sqlerrm<>'equipment_unit_retired' then raise; end if; end;
 if (select count(*) from public.vacleaner_equipment_unit_events where id in (req,free_req) and action='repair_recorded')<>2 then raise exception 'repair audit missing'; end if;
 if has_function_privilege('authenticated','public.vacleaner_admin_start_equipment_repair(uuid,uuid,text,integer,date,text,uuid)','EXECUTE') then raise exception 'unexpected execute grant'; end if;
end $test$;
select 'PASS paid and no-cost repair, idempotency, expense category, capacity, archive protection and audit' as result;
