begin;

do $qa$
declare a uuid; u uuid:=gen_random_uuid(); e uuid; s timestamptz; cap integer; cnt bigint; r jsonb;
begin
 select user_id into a from public.admin_users limit 1;
 if a is null then raise exception 'QA admin missing'; end if;
 perform public.vacleaner_admin_record_acquisition_batch(array[u],'jimmy','BX 7 Pro',true,3731,'2026-06-17','QA','QA confirmation',a);
 select id into e from public.vacleaner_expenses where equipment_unit_id=u;
 select updated_at into s from public.vacleaner_equipment_units where id=u;
 select capacity into cap from public.vacleaner_inventory where resource_code='jimmy';
 select count(*) into cnt from public.vacleaner_expenses;
 perform public.vacleaner_admin_propose_equipment_metadata(u,'BX 7 Pro',3831,'2026-06-18','QA confirmed correction',s,a);
 select updated_at into s from public.vacleaner_equipment_units where id=u;
 begin update public.vacleaner_expenses set amount=3831 where id=e;
 raise exception 'direct mutation accepted'; exception when others then if sqlerrm<>'linked_acquisition_requires_correction' then raise; end if; end;
 begin perform public.vacleaner_admin_confirm_equipment_correction(u,'BX 7 Pro',3832,'2026-06-18','QA confirmed correction',s,a);
 raise exception 'unreviewed change accepted'; exception when others then if sqlerrm<>'equipment_metadata_stale' then raise; end if; end;
 begin perform public.vacleaner_admin_confirm_equipment_correction(u,'BX 7 Pro',3831,'2026-06-18','QA confirmed correction',s,null);
 raise exception 'unauthorized confirmation accepted'; exception when others then if sqlerrm<>'forbidden' then raise; end if; end;
 begin perform public.vacleaner_admin_confirm_equipment_correction(u,'BX 7 Pro',3831,'2026-06-18','QA confirmed correction',s-interval '1 second',a);
 raise exception 'stale revision accepted'; exception when others then if sqlerrm<>'equipment_metadata_stale' then raise; end if; end;
 -- Even a service-role caller who knows the exact transaction marker cannot edit the linked expense directly.
 perform pg_catalog.set_config('vacleaner.equipment_confirmed_correction',e::text||':'||u::text||':3831:2026-06-18:'||a::text,true);
 execute 'set local role service_role';
 begin update public.vacleaner_expenses set amount=3831,spent_on='2026-06-18',updated_by=a where id=e;
 raise exception 'direct service role mutation accepted'; exception when others then if sqlerrm<>'linked_acquisition_requires_correction' then raise; end if; end;
 execute 'reset role';
 perform pg_catalog.set_config('vacleaner.equipment_confirmed_correction','',true);
 r:=public.vacleaner_admin_confirm_equipment_correction(u,'BX 7 Pro',3831,'2026-06-18','QA confirmed correction',s,a);
 if not (r->>'changed')::boolean then raise exception 'confirmation missing'; end if;
 if not exists(select 1 from public.vacleaner_equipment_units where id=u and purchase_cost=3831 and purchased_on='2026-06-18' and purchase_metadata_proposal is null) then raise exception 'unit mismatch'; end if;
 if not exists(select 1 from public.vacleaner_expenses where id=e and equipment_unit_id=u and amount=3831 and spent_on='2026-06-18' and vendor='QA' and note='QA confirmation') then raise exception 'expense mismatch'; end if;
 r:=public.vacleaner_admin_confirm_equipment_correction(u,'BX 7 Pro',3831,'2026-06-18','QA confirmed correction',s,a);
 if (r->>'changed')::boolean then raise exception 'retry mutated'; end if;
 if (select count(*) from public.vacleaner_expenses)<>cnt or (select capacity from public.vacleaner_inventory where resource_code='jimmy')<>cap then raise exception 'duplicate or capacity mutation'; end if;
 if (select count(*) from public.vacleaner_equipment_unit_events where unit_id=u and action='metadata_updated' and note::jsonb->>'kind'='linked_purchase_confirmed')<>1 then raise exception 'audit mismatch'; end if;
 if has_function_privilege('anon','public.vacleaner_admin_confirm_equipment_correction(uuid,text,integer,date,text,timestamptz,uuid)','EXECUTE') or has_function_privilege('authenticated','public.vacleaner_admin_confirm_equipment_correction(uuid,text,integer,date,text,timestamptz,uuid)','EXECUTE') then raise exception 'unexpected grants'; end if;
end $qa$;
select 'PASS confirmed correction / same expense / exact proposal / direct write blocked / retry / audit / capacity' as result;

rollback;
