-- Execute only in isolated staging with BEGIN/ROLLBACK.
do $test$
declare a uuid; bx uuid; oldj uuid; newj uuid:=gen_random_uuid(); je uuid; be uuid; before_count bigint; before_sum bigint; row record;
begin
 select user_id into a from public.admin_users limit 1;
 if a is null then raise exception 'QA requires staging admin'; end if;
 select id into bx from public.vacleaner_equipment_units where resource_code='jimmy' and unit_number=1 and purchase_cost is null;
 select id into oldj from public.vacleaner_equipment_units where resource_code='jimmy' and unit_number=2 and purchase_cost is null;
 if bx is null or oldj is null or (select count(*) from public.vacleaner_equipment_units)<>8 then raise exception 'QA fixture baseline differs'; end if;
 perform public.vacleaner_admin_record_acquisition(bx,'jimmy',false,4500,'2024-04-02','QA','QA historical source',a);
 select id into je from public.vacleaner_expenses where equipment_unit_id=bx;
 insert into public.vacleaner_expenses(spent_on,amount,category,cost_type,note,created_by,updated_by) values('2026-06-17',3750,'equipment','investment','QA BX',a,a) returning id into be;
 insert into public.vacleaner_expenses(spent_on,amount,category,cost_type,note,created_by,updated_by) values('2026-08-12',3050,'improvement','investment','QA Puzzi improvement',a,a);
 perform public.vacleaner_admin_add_equipment_unit('jimmy','QA new',a,newj);
 perform public.vacleaner_admin_set_equipment_unit_status(oldj,'retired','QA retirement',a);
 select count(*),coalesce(sum(amount),0) into before_count,before_sum from public.vacleaner_expenses;
 perform public.vacleaner_admin_reconcile_jimmy_purchases(bx,oldj,je,be,4500,'2024-04-02',3750,'2026-06-17',null);
 for row in select id,resource_code,physical_model from public.vacleaner_equipment_units where resource_code in ('puzzi','sc2','abir') loop
  perform public.vacleaner_admin_set_purchase_estimate(row.id,row.physical_model,case row.resource_code when 'puzzi' then 24000 when 'sc2' then 6500 else 5000 end,'legacy_baseline',null);
 end loop;
 perform public.vacleaner_admin_set_purchase_estimate(newj,'Jimmy JV35',2900,'pending_reconciliation',null);
 if (select count(*) from public.vacleaner_equipment_units)<>9 or (select count(*) from public.vacleaner_equipment_units where status<>'retired')<>8 or (select sum(purchase_cost) from public.vacleaner_equipment_units)<>82150 or (select sum(purchase_cost) from public.vacleaner_equipment_units where status<>'retired')<>77650 or (select sum(purchase_cost) from public.vacleaner_equipment_units where status='retired')<>4500 then raise exception 'incorrect approved fleet totals'; end if;
 if (select count(*) from public.vacleaner_expenses)<>before_count or (select coalesce(sum(amount),0) from public.vacleaner_expenses)<>before_sum then raise exception 'reconciliation altered financial totals'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>2 or exists(select 1 from public.vacleaner_equipment_units where id=newj and purchased_on is not null) or exists(select 1 from public.vacleaner_expenses where equipment_unit_id=newj) then raise exception 'capacity or pending date/expense invalid'; end if;
 if not exists(select 1 from public.vacleaner_equipment_unit_events where unit_id=bx and action='acquisition_reconciled' and actor_id is null and note::jsonb->>'actorSource'='database_maintenance') then raise exception 'maintenance audit missing'; end if;
 execute 'set local role service_role';
 begin
   perform public.vacleaner_admin_reconcile_jimmy_purchases(bx,oldj,je,be,4500,'2024-04-02',3750,'2026-06-17',null);
   raise exception 'service role bypass';
 exception when others then if sqlerrm<>'forbidden' then raise; end if; end;
 execute 'reset role';
end $test$;
select 'PASS full 9/8/1 fleet reconciliation, 82150/77650/4500, no expense change, pending date and maintenance audit' as result;
