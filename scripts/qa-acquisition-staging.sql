begin;
do $qa$
declare
 actor uuid;
 uid uuid := gen_random_uuid();
 existing_id uuid := gen_random_uuid();
 cap integer;
 result jsonb;
begin
 if not exists(select 1 from vacleaner_stage.identity) then raise exception 'staging identity missing'; end if;
 select a.user_id into strict actor from public.admin_users a join auth.users u on u.id=a.user_id limit 1;
 select capacity into strict cap from public.vacleaner_inventory where resource_code='jimmy';
 result := public.vacleaner_admin_record_acquisition(uid,'jimmy',true,2900,current_date,'QA','QA',actor);
 if (result->>'changed')::boolean is distinct from true then raise exception 'new acquisition failed'; end if;
 result := public.vacleaner_admin_record_acquisition(uid,'jimmy',true,2900,current_date,'QA','QA',actor);
 if (result->>'changed')::boolean is distinct from false then raise exception 'retry failed'; end if;
 if (select count(*) from public.vacleaner_expenses where equipment_unit_id=uid and archived_at is null)<>1 then raise exception 'duplicate or missing expense'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>cap+1 then raise exception 'capacity mismatch'; end if;
 perform public.vacleaner_admin_add_equipment_unit('jimmy','QA',actor,existing_id);
 select capacity into strict cap from public.vacleaner_inventory where resource_code='jimmy';
 result := public.vacleaner_admin_record_acquisition(existing_id,'jimmy',false,2900,current_date,'QA','QA',actor);
 if (result->>'changed')::boolean is distinct from true then raise exception 'existing acquisition failed'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>cap then raise exception 'existing acquisition changed capacity'; end if;
 if not exists(select 1 from public.vacleaner_expenses where equipment_unit_id=existing_id and amount=2900 and category='equipment' and cost_type='investment' and archived_at is null) then raise exception 'missing investment'; end if;
end
$qa$;
rollback;
select 'PASS acquisition and retry; fixtures rolled back' as result;
