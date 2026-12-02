-- Run in a transaction and roll back all test fixtures.
do $test$
declare a uuid; b uuid:=gen_random_uuid(); j uuid:=gen_random_uuid(); je uuid; be uuid; result jsonb; c integer; total bigint; n int;
begin
 select user_id into a from public.admin_users limit 1;
 if a is null then raise exception 'QA requires staging admin'; end if;
 perform public.vacleaner_admin_record_acquisition(b,'jimmy',true,4500,'2024-04-02','QA','QA old',a);
 select id into je from public.vacleaner_expenses where equipment_unit_id=b;
 perform public.vacleaner_admin_add_equipment_unit('jimmy','QA retired',a,j);
 perform public.vacleaner_admin_set_equipment_unit_status(j,'retired','QA retire',a);
 insert into public.vacleaner_expenses(spent_on,amount,category,cost_type,vendor,note,created_by,updated_by)
 values('2026-06-17',3750,'equipment','investment','QA','QA BX',a,a) returning id into be;
 select capacity into c from public.vacleaner_inventory where resource_code='jimmy';
 select sum(amount),count(*) into total,n from public.vacleaner_expenses where id in (je,be);
 begin
   update public.vacleaner_expenses set equipment_unit_id=j where id=je;
   raise exception 'guard failed';
 exception when others then if sqlerrm<>'linked_acquisition_requires_correction' then raise; end if; end;
 begin
   perform public.vacleaner_admin_reconcile_jimmy_purchases(b,j,je,be,4499,'2024-04-02',3750,'2026-06-17',a);
   raise exception 'wrong amount accepted';
 exception when others then if sqlerrm<>'reconciliation_conflict' then raise; end if; end;
 if (select equipment_unit_id from public.vacleaner_expenses where id=je)<>b then raise exception 'conflict changed link'; end if;
 result:=public.vacleaner_admin_reconcile_jimmy_purchases(b,j,je,be,4500,'2024-04-02',3750,'2026-06-17',a);
 if not (result->>'changed')::boolean then raise exception 'missing change'; end if;
 if not exists(select 1 from public.vacleaner_equipment_units where id=b and physical_model='BX 7 Pro' and purchase_cost=3750 and purchased_on='2026-06-17' and status='ready') then raise exception 'BX not reconciled'; end if;
 if not exists(select 1 from public.vacleaner_equipment_units where id=j and physical_model='Jimmy JV35' and purchase_cost=4500 and purchased_on='2024-04-02' and status='retired') then raise exception 'Jimmy not reconciled'; end if;
 if (select equipment_unit_id from public.vacleaner_expenses where id=je)<>j or (select equipment_unit_id from public.vacleaner_expenses where id=be)<>b then raise exception 'links wrong'; end if;
 if (select sum(amount) from public.vacleaner_expenses where id in (je,be))<>total or (select count(*) from public.vacleaner_expenses where id in (je,be))<>n then raise exception 'financial totals changed'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>c then raise exception 'capacity changed'; end if;
 result:=public.vacleaner_admin_reconcile_jimmy_purchases(b,j,je,be,4500,'2024-04-02',3750,'2026-06-17',a);
 if (result->>'changed')::boolean or (select count(*) from public.vacleaner_equipment_unit_events where unit_id in (b,j) and action='acquisition_reconciled')<>2 then raise exception 'retry not idempotent'; end if;
 if has_function_privilege('authenticated','public.vacleaner_admin_reconcile_jimmy_purchases(uuid,uuid,uuid,uuid,integer,date,integer,date,uuid)','EXECUTE') or has_function_privilege('anon','public.vacleaner_admin_reconcile_jimmy_purchases(uuid,uuid,uuid,uuid,integer,date,integer,date,uuid)','EXECUTE') then raise exception 'unexpected execute grant'; end if;
end $test$;
select 'PASS historical reconciliation, financial and capacity invariants, guard, audit, conflict and retry' as result;
