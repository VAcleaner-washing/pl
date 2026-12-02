-- Run after migration inside a transaction; roll back test data.
do $test$
declare a uuid; ids uuid[]:=array[gen_random_uuid(),gen_random_uuid()]; bad uuid:=gen_random_uuid(); n integer; c integer; r jsonb;
begin
 select user_id into a from public.admin_users limit 1;
 if a is null then raise exception 'QA requires staging admin'; end if;
 select capacity into c from public.vacleaner_inventory where resource_code='jimmy';
 r:=public.vacleaner_admin_record_acquisition_batch(ids,'jimmy','BX 7 Pro',true,3750,(now() at time zone 'Europe/Kyiv')::date,'QA','QA batch',a);
 if (r->>'quantity')::int<>2 or (r->>'total')::int<>7500 or (r->>'createdPurchases')::int<>2 then raise exception 'batch result mismatch'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>c+2 then raise exception 'capacity mismatch'; end if;
 select count(*) into n from public.vacleaner_expenses where equipment_unit_id=any(ids) and amount=3750 and archived_at is null;
 if n<>2 then raise exception 'expense count mismatch'; end if;
 r:=public.vacleaner_admin_record_acquisition_batch(ids,'jimmy','BX 7 Pro',true,3750,(now() at time zone 'Europe/Kyiv')::date,'QA','QA batch',a);
 if (r->>'changed')::boolean or (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>c+2 then raise exception 'retry changed capacity'; end if;
 begin
   perform public.vacleaner_admin_record_acquisition_batch(array[bad,ids[2]],'jimmy','Jimmy JV35',true,3750,(now() at time zone 'Europe/Kyiv')::date,'QA','QA batch',a);
   raise exception 'expected conflict missing';
 exception when others then if sqlerrm<>'acquisition_conflict' then raise; end if; end;
 if exists(select 1 from public.vacleaner_equipment_units where id=bad) then raise exception 'atomicity failed'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>c+2 then raise exception 'atomic rollback capacity failed'; end if;
 if has_function_privilege('authenticated','public.vacleaner_admin_record_acquisition_batch(uuid[],text,text,boolean,integer,date,text,text,uuid)','EXECUTE') then raise exception 'unexpected authenticated grant'; end if;
end $test$;
select 'PASS batch purchase, idempotent retry, model conflict, transaction rollback, grant restriction' as result;
