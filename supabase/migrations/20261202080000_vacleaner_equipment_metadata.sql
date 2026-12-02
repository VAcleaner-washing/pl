begin;
-- Edit historical physical-unit metadata only. No financial ledger or capacity writes.
-- Linked acquisitions must use an explicit financial correction workflow.
alter table public.vacleaner_equipment_unit_events drop constraint vacleaner_equipment_unit_events_action_check;
alter table public.vacleaner_equipment_unit_events add constraint vacleaner_equipment_unit_events_action_check
 check (action in ('import','create','status_change','acquisition_reconciled','acquisition_estimated','acquisition_recorded','note_updated','repair_recorded','metadata_updated'));

create function public.vacleaner_admin_update_equipment_metadata(
 p_unit_id uuid,p_model text,p_cost integer,p_date date,p_note text,p_expected_updated_at timestamptz,p_actor_id uuid
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 u public.vacleaner_equipment_units%rowtype;
 v_source text;
 v_note text:=btrim(coalesce(p_note,''));
begin
 if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id) then raise exception 'forbidden'; end if;
 if p_unit_id is null or p_model is null or p_expected_updated_at is null
 or (p_cost is not null and p_cost not between 1 and 10000000)
 or (p_date is not null and (p_cost is null or p_date>(now() at time zone 'Europe/Kyiv')::date))
 or length(v_note)>300 then raise exception 'invalid_equipment_metadata'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 lock table public.vacleaner_expenses in share row exclusive mode;
 select * into u from public.vacleaner_equipment_units where id=p_unit_id for update;
 if not found then raise exception 'equipment_unit_not_found'; end if;
 if not ((u.resource_code='puzzi' and p_model='Kärcher Puzzi 8/1') or
 (u.resource_code='sc2' and p_model='Kärcher SC 2 Deluxe') or
 (u.resource_code='abir' and p_model='ABIR WD8') or
 (u.resource_code='jimmy' and p_model in ('Jimmy JV35','BX 7 Pro')))
 then raise exception 'invalid_equipment_metadata'; end if;
 if u.physical_model is not distinct from p_model and u.purchase_cost is not distinct from p_cost
 and u.purchased_on is not distinct from p_date and u.note is not distinct from v_note
 then return jsonb_build_object('changed',false,'unitId',u.id); end if;
 if u.updated_at is distinct from p_expected_updated_at then raise exception 'equipment_metadata_stale'; end if;
 if u.purchase_source='recorded_purchase' or exists(select 1 from public.vacleaner_expenses
 where equipment_unit_id=u.id and archived_at is null and category='equipment' and cost_type='investment') then
   if u.physical_model is distinct from p_model or u.purchase_cost is distinct from p_cost or u.purchased_on is distinct from p_date
   then raise exception 'equipment_linked_purchase_correction_required'; end if;
   v_source:=u.purchase_source;
 else
   v_source:=case when p_cost is null then null when u.purchase_source='pending_reconciliation' then 'pending_reconciliation' else 'legacy_baseline' end;
 end if;
 update public.vacleaner_equipment_units set physical_model=p_model,purchase_cost=p_cost,purchased_on=p_date,
 purchase_source=v_source,note=v_note,updated_at=now() where id=u.id;
 insert into public.vacleaner_equipment_unit_events(unit_id,action,from_status,to_status,actor_id,note)
 values(u.id,'metadata_updated',u.status,u.status,p_actor_id,jsonb_build_object('oldModel',u.physical_model,'model',p_model,'oldCost',u.purchase_cost,'newCost',p_cost,'oldDate',u.purchased_on,'newDate',p_date,'oldSource',u.purchase_source,'newSource',v_source,'oldNote',u.note,'newNote',v_note)::text);
 return jsonb_build_object('changed',true,'unitId',u.id);
end;
$$;
revoke all on function public.vacleaner_admin_update_equipment_metadata(uuid,text,integer,date,text,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_update_equipment_metadata(uuid,text,integer,date,text,timestamptz,uuid) to service_role;
commit;
