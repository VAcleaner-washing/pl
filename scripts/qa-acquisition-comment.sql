-- Run only against disposable PostgreSQL or authorized staging with the migration installed.
begin;
do $test$
declare
  actor uuid; unit_id uuid:=gen_random_uuid(); expense uuid; ordinary uuid; archived uuid;
  req uuid:=gen_random_uuid(); receipt jsonb; result jsonb; protected_expense jsonb; protected_unit jsonb;
  target uuid; denied_role text;
begin
  select user_id into strict actor from public.admin_users limit 1;
  receipt:=public.vacleaner_admin_record_acquisition(unit_id,'jimmy',true,3210,'2026-01-10','QA vendor','QA original',actor);
  expense:=(receipt->>'expenseId')::uuid;
  select to_jsonb(e) into protected_expense from public.vacleaner_expenses e where id=expense;
  select to_jsonb(u) into protected_unit from public.vacleaner_equipment_units u where id=unit_id;

  result:=public.vacleaner_save_acquisition_comment(expense,unit_id,0,req,E'  QA extra\n',actor);
  assert result='{"revision":1,"comment":"QA extra"}'::jsonb;
  assert result=public.vacleaner_save_acquisition_comment(expense,unit_id,0,req,'QA extra',actor);
  begin
    perform public.vacleaner_save_acquisition_comment(expense,unit_id,0,gen_random_uuid(),'stale',actor);
    raise exception 'stale write accepted';
  exception when others then if sqlerrm<>'stale_comment' then raise; end if; end;
  perform public.vacleaner_save_acquisition_comment(expense,unit_id,1,gen_random_uuid(),'QA edit',actor);
  perform public.vacleaner_save_acquisition_comment(expense,unit_id,2,gen_random_uuid(),'  ',actor);
  assert (select array_agg(comment order by revision) from public.vacleaner_acquisition_comments where expense_id=expense)=array['QA extra','QA edit',''];
  assert (select array_agg(previous_comment order by revision) from public.vacleaner_acquisition_comments where expense_id=expense)=array['','QA extra','QA edit'];
  assert (select bool_and(actor_id=actor and created_at is not null) from public.vacleaner_acquisition_comments where expense_id=expense);
  begin
    perform public.vacleaner_save_acquisition_comment(expense,unit_id,3,gen_random_uuid(),repeat('x',501),actor);
    raise exception 'length limit missed';
  exception when others then if sqlerrm<>'invalid_comment' then raise; end if; end;
  begin
    perform public.vacleaner_save_acquisition_comment(expense,unit_id,3,gen_random_uuid(),'QA',gen_random_uuid());
    raise exception 'non-admin accepted';
  exception when others then if sqlerrm<>'forbidden' then raise; end if; end;
  foreach denied_role in array array['anon','authenticated'] loop
    assert not has_function_privilege(denied_role,'public.vacleaner_save_acquisition_comment(uuid,uuid,integer,uuid,text,uuid)','EXECUTE');
    assert not has_table_privilege(denied_role,'public.vacleaner_acquisition_comments','SELECT,INSERT,UPDATE,DELETE');
  end loop;
  assert not has_table_privilege('service_role','public.vacleaner_acquisition_comments','INSERT,UPDATE,DELETE');
  insert into public.vacleaner_expenses(amount,category,cost_type,created_by,updated_by)
    values(777,'chemistry','operating',actor,actor) returning id into ordinary;
  insert into public.vacleaner_expenses(amount,spent_on,category,cost_type,equipment_unit_id,created_by,updated_by,archived_by,archived_at)
    values(3210,'2026-01-10','equipment','investment',unit_id,actor,actor,actor,now()) returning id into archived;
  foreach target in array array[ordinary,archived,gen_random_uuid()] loop
    begin
      perform public.vacleaner_save_acquisition_comment(target,unit_id,0,gen_random_uuid(),'QA',actor);
      raise exception 'wrong target accepted';
    exception when others then if sqlerrm<>'linked_purchase_unavailable' then raise; end if; end;
  end loop;
  begin
    update public.vacleaner_expenses set note='replacement' where id=expense;
    raise exception 'linked guard missing';
  exception when others then if sqlerrm<>'linked_acquisition_requires_correction' then raise; end if; end;
  result:=public.vacleaner_admin_record_acquisition(unit_id,'jimmy',true,3210,'2026-01-10','QA vendor','QA original',actor);
  assert result=jsonb_build_object('changed',false,'unitId',unit_id,'expenseId',expense);
  assert (select to_jsonb(e)=protected_expense from public.vacleaner_expenses e where id=expense);
  assert (select to_jsonb(u)=protected_unit from public.vacleaner_equipment_units u where id=unit_id);
  update public.vacleaner_expenses set note='ordinary edit',archived_by=actor,archived_at=now() where id=ordinary;
  assert (select archived_at is not null and note='ordinary edit' from public.vacleaner_expenses where id=ordinary);
end $test$;
rollback;
