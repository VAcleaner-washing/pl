-- Run in a transaction and roll back all test fixtures.
do $test$
declare a uuid; u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); e uuid; r jsonb; c integer;
begin
 select user_id into a from public.admin_users limit 1;
 if a is null then raise exception 'QA requires staging admin'; end if;
 perform public.vacleaner_admin_add_equipment_unit('jimmy','QA pending',a,u);
 perform public.vacleaner_admin_add_equipment_unit('jimmy','QA estimate',a,v);
 select capacity into c from public.vacleaner_inventory where resource_code='jimmy';
 r:=public.vacleaner_admin_set_purchase_estimate(u,'Jimmy JV35',2900,'pending_reconciliation',a);
 if not (r->>'changed')::boolean then raise exception 'missing pending change'; end if;
 r:=public.vacleaner_admin_set_purchase_estimate(u,'Jimmy JV35',2900,'pending_reconciliation',a);
 if (r->>'changed')::boolean then raise exception 'estimate not idempotent'; end if;
 if exists(select 1 from public.vacleaner_expenses where equipment_unit_id=u)
 or not exists(select 1 from public.vacleaner_equipment_units where id=u and purchase_cost=2900 and purchased_on is null and purchase_source='pending_reconciliation') then raise exception 'pending data invented'; end if;
 begin
  perform public.vacleaner_admin_record_acquisition_batch(array[u],'jimmy','Jimmy JV35',false,2900,null,'QA','QA',a);
  raise exception 'missing date accepted';
 exception when others then if sqlerrm<>'invalid_acquisition' then raise; end if; end;
 insert into public.vacleaner_expenses(spent_on,amount,category,cost_type,vendor,note,created_by,updated_by)
 values('2026-06-17',2900,'equipment','investment','QA','QA pending expense',a,a) returning id into e;
 begin
  perform public.vacleaner_admin_record_acquisition_batch(array[u],'jimmy','Jimmy JV35',false,2900,'2026-06-17','QA','QA',a);
  raise exception 'duplicate existing expense accepted';
 exception when others then if sqlerrm<>'existing_expense_requires_reconciliation' then raise; end if; end;
 r:=public.vacleaner_admin_link_equipment_purchase(u,e,'Jimmy JV35',2900,'2026-06-17',a);
 if not (r->>'changed')::boolean then raise exception 'link failed'; end if;
 r:=public.vacleaner_admin_link_equipment_purchase(u,e,'Jimmy JV35',2900,'2026-06-17',a);
 if (r->>'changed')::boolean then raise exception 'link retry changed'; end if;
 if (select count(*) from public.vacleaner_expenses where equipment_unit_id=u)<>1 then raise exception 'linked duplicate'; end if;
 perform public.vacleaner_admin_set_purchase_estimate(v,'BX 7 Pro',3751,'legacy_baseline',a);
 r:=public.vacleaner_admin_record_acquisition_batch(array[v],'jimmy','BX 7 Pro',false,3751,'2026-06-17','QA','QA',a);
 if not (r->>'changed')::boolean then raise exception 'estimated acquisition failed'; end if;
 r:=public.vacleaner_admin_record_acquisition_batch(array[v],'jimmy','BX 7 Pro',false,3751,'2026-06-17','QA','QA',a);
 if (r->>'changed')::boolean then raise exception 'record retry changed'; end if;
 if (select count(*) from public.vacleaner_equipment_unit_events where unit_id=v and action='acquisition_recorded')<>1 then raise exception 'record audit duplicate'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>c then raise exception 'reconciliation changed capacity'; end if;
 r:=public.vacleaner_admin_update_equipment_note(u,'QA note',a);
 if not (r->>'changed')::boolean then raise exception 'note failed'; end if;
 if has_function_privilege('authenticated','public.vacleaner_admin_link_equipment_purchase(uuid,uuid,text,integer,date,uuid)','EXECUTE') then raise exception 'unexpected execute grant'; end if;
end $test$;
select 'PASS estimates, pending date, existing-expense link, duplicate protection, audit and notes' as result;
