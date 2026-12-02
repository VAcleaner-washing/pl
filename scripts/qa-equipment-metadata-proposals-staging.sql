-- Staging only; every fixture is rolled back.
begin;
do $qa$
declare a uuid; u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); stamp timestamptz; old_u jsonb; old_e jsonb; cap integer; r jsonb;
begin
 select user_id into a from public.admin_users order by user_id limit 1;
 if a is null then raise exception 'QA requires staging admin'; end if;
 perform public.vacleaner_admin_record_acquisition_batch(array[u],'jimmy','BX 7 Pro',true,3751,'2026-06-17','QA','QA proposal fixture',a);
 select to_jsonb(x)-'updated_at'-'purchase_metadata_proposal',updated_at into old_u,stamp from public.vacleaner_equipment_units x where id=u;
 select to_jsonb(x) into old_e from public.vacleaner_expenses x where equipment_unit_id=u;
 select capacity into cap from public.vacleaner_inventory where resource_code='jimmy';
 r:=public.vacleaner_admin_propose_equipment_metadata(u,'BX 7 Pro',3851,'2026-06-18','QA verified proposal',stamp,a);
 if not (r->>'changed')::boolean then raise exception 'proposal not saved'; end if;
 r:=public.vacleaner_admin_propose_equipment_metadata(u,'BX 7 Pro',3851,'2026-06-18','QA verified proposal',stamp,a);
 if (r->>'changed')::boolean then raise exception 'proposal duplicate'; end if;
 if (select to_jsonb(x)-'updated_at'-'purchase_metadata_proposal' from public.vacleaner_equipment_units x where id=u) is distinct from old_u then raise exception 'canonical acquisition changed'; end if;
 if (select to_jsonb(x) from public.vacleaner_expenses x where equipment_unit_id=u) is distinct from old_e then raise exception 'ledger changed'; end if;
 if (select purchase_metadata_proposal from public.vacleaner_equipment_units where id=u) is distinct from jsonb_build_object('model','BX 7 Pro','cost',3851,'date','2026-06-18'::date,'reason','QA verified proposal') then raise exception 'proposal readback mismatch'; end if;
 if (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>cap then raise exception 'capacity changed'; end if;
 begin
 perform public.vacleaner_admin_propose_equipment_metadata(u,'BX 7 Pro',3900,'2026-06-18','QA stale proposal',stamp,a);
 raise exception 'stale proposal accepted';
 exception when others then if sqlerrm<>'equipment_metadata_stale' then raise; end if; end;
 select updated_at into stamp from public.vacleaner_equipment_units where id=u;
 begin
 perform public.vacleaner_admin_propose_equipment_metadata(u,'ABIR WD8',3900,'2026-06-18','QA wrong resource',stamp,a);
 raise exception 'invalid model accepted';
 exception when others then if sqlerrm<>'invalid_equipment_metadata' then raise; end if; end;
 begin
 perform public.vacleaner_admin_propose_equipment_metadata(u,'BX 7 Pro',3900,'2026-06-18','QA missing actor',stamp,null);
 raise exception 'unauthorized proposal accepted';
 exception when others then if sqlerrm<>'forbidden' then raise; end if; end;
 perform public.vacleaner_admin_add_equipment_unit('jimmy','QA unlinked',a,v);
 select updated_at into stamp from public.vacleaner_equipment_units where id=v;
 begin
 perform public.vacleaner_admin_propose_equipment_metadata(v,'Jimmy JV35',2900,null,'QA unlinked proposal',stamp,a);
 raise exception 'unlinked proposal accepted';
 exception when others then if sqlerrm<>'equipment_purchase_not_linked' then raise; end if; end;
 if (select count(*) from public.vacleaner_equipment_unit_events where unit_id=u and action='metadata_updated')<>1 then raise exception 'proposal audit mismatch'; end if;
 if has_function_privilege('anon','public.vacleaner_admin_propose_equipment_metadata(uuid,text,integer,date,text,timestamptz,uuid)','EXECUTE') or has_function_privilege('authenticated','public.vacleaner_admin_propose_equipment_metadata(uuid,text,integer,date,text,timestamptz,uuid)','EXECUTE') then raise exception 'unexpected grant'; end if;
end $qa$;
rollback;
select 'PASS: linked correction proposal, exact readback, retry, stale, wrong model, authorization, unlinked rejection, unchanged recorded expense and capacity' as result;
