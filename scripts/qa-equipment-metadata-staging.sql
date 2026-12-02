-- Run against staging only. All fixtures roll back.
begin;
do $qa$
declare a uuid; u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); before_exp integer; before_sum bigint; cap integer; stamp timestamptz; r jsonb; old_status text;
begin
 select user_id into a from public.admin_users order by user_id limit 1;
 if a is null then raise exception 'QA requires staging admin'; end if;
 select count(*),coalesce(sum(amount),0) into before_exp,before_sum from public.vacleaner_expenses;
 perform public.vacleaner_admin_add_equipment_unit('jimmy','QA metadata fixture',a,u);
 select updated_at,status into stamp,old_status from public.vacleaner_equipment_units where id=u;
 select capacity into cap from public.vacleaner_inventory where resource_code='jimmy';
 r:=public.vacleaner_admin_update_equipment_metadata(u,'Jimmy JV35',2900,null,'QA historical',stamp,a);
 if not (r->>'changed')::boolean then raise exception 'initial metadata not saved'; end if;
 select updated_at into stamp from public.vacleaner_equipment_units where id=u;
 r:=public.vacleaner_admin_update_equipment_metadata(u,'Jimmy JV35',3100,'2026-11-29','QA corrected',stamp,a);
 if not (r->>'changed')::boolean then raise exception 'metadata not editable'; end if;
 r:=public.vacleaner_admin_update_equipment_metadata(u,'Jimmy JV35',3100,'2026-11-29','QA corrected',stamp,a);
 if (r->>'changed')::boolean then raise exception 'retry created duplicate'; end if;
 if not exists(select 1 from public.vacleaner_equipment_units where id=u and purchase_cost=3100 and purchased_on='2026-11-29' and physical_model='Jimmy JV35' and status=old_status) then raise exception 'metadata readback mismatch'; end if;
 begin
 perform public.vacleaner_admin_update_equipment_metadata(u,'Jimmy JV35',3300,'2026-11-29','QA stale',stamp-interval '1 second',a);
 raise exception 'stale edit accepted';
 exception when others then if sqlerrm<>'equipment_metadata_stale' then raise; end if; end;
 begin
 perform public.vacleaner_admin_update_equipment_metadata(u,'Kärcher Puzzi 8/1',3100,'2026-11-29','QA wrong model',stamp,a);
 raise exception 'wrong rental resource accepted';
 exception when others then if sqlerrm<>'invalid_equipment_metadata' then raise; end if; end;
 begin
 perform public.vacleaner_admin_update_equipment_metadata(u,'Jimmy JV35',3100,'2099-12-31','QA future',stamp,a);
 raise exception 'future purchase date accepted';
 exception when others then if sqlerrm<>'invalid_equipment_metadata' then raise; end if; end;
 begin
 perform public.vacleaner_admin_update_equipment_metadata(u,'Jimmy JV35',3100,'2026-11-29','QA unauthorized',stamp,null);
 raise exception 'missing actor accepted';
 exception when others then if sqlerrm<>'forbidden' then raise; end if; end;
 if (select count(*) from public.vacleaner_equipment_unit_events where unit_id=u and action='metadata_updated')<>2 then raise exception 'audit count mismatch'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>cap then raise exception 'capacity changed'; end if;
 if (select count(*) from public.vacleaner_expenses)<>before_exp or (select coalesce(sum(amount),0) from public.vacleaner_expenses)<>before_sum then raise exception 'ledger changed'; end if;
 perform public.vacleaner_admin_record_acquisition_batch(array[v],'jimmy','BX 7 Pro',true,3751,'2026-06-17','QA','QA linked fixture',a);
 select updated_at into stamp from public.vacleaner_equipment_units where id=v;
 begin
 perform public.vacleaner_admin_update_equipment_metadata(v,'BX 7 Pro',3752,'2026-06-17','QA invalid linked edit',stamp,a);
 raise exception 'linked purchase silently changed';
 exception when others then if sqlerrm<>'equipment_linked_purchase_correction_required' then raise; end if; end;
 if has_function_privilege('authenticated','public.vacleaner_admin_update_equipment_metadata(uuid,text,integer,date,text,timestamptz,uuid)','EXECUTE') or has_function_privilege('anon','public.vacleaner_admin_update_equipment_metadata(uuid,text,integer,date,text,timestamptz,uuid)','EXECUTE') then raise exception 'unexpected grant'; end if;
end $qa$;
rollback;
select 'PASS: metadata create/edit/retry/stale/model/date/auth/audit/ledger/capacity/linked guard' as result;
