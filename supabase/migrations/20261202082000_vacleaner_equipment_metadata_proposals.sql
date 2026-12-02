begin;
-- Preserve the original linked expense and its canonical metadata. The owner can
-- save proposed physical-unit details separately for review. This procedure
-- never changes an expense, association, capacity or status.
alter table public.vacleaner_equipment_units add column purchase_metadata_proposal jsonb;
alter table public.vacleaner_equipment_units add constraint vacleaner_equipment_metadata_proposal_check
 check (purchase_metadata_proposal is null or jsonb_typeof(purchase_metadata_proposal)='object');

create function public.vacleaner_admin_propose_equipment_metadata(
 p_unit_id uuid,p_model text,p_cost integer,p_date date,p_note text,p_expected_updated_at timestamptz,p_actor_id uuid
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare u public.vacleaner_equipment_units%rowtype; v_proposal jsonb; v_note text:=btrim(coalesce(p_note,''));
begin
 if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id) then raise exception 'forbidden'; end if;
 if p_unit_id is null or p_model is null or p_expected_updated_at is null or p_cost is null or p_cost not between 1 and 10000000
 or (p_date is not null and p_date>(now() at time zone 'Europe/Kyiv')::date)
 or length(v_note)<1 or length(v_note)>300 then raise exception 'invalid_equipment_metadata'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 lock table public.vacleaner_expenses in share row exclusive mode;
 select * into u from public.vacleaner_equipment_units where id=p_unit_id for update;
 if not found then raise exception 'equipment_unit_not_found'; end if;
 if not ((u.resource_code='puzzi' and p_model='Kärcher Puzzi 8/1') or
 (u.resource_code='sc2' and p_model='Kärcher SC 2 Deluxe') or
 (u.resource_code='abir' and p_model='ABIR WD8') or
 (u.resource_code='jimmy' and p_model in ('Jimmy JV35','BX 7 Pro')))
 then raise exception 'invalid_equipment_metadata'; end if;
 if u.purchase_source is distinct from 'recorded_purchase' and not exists(select 1 from public.vacleaner_expenses
 where equipment_unit_id=u.id and archived_at is null and category='equipment' and cost_type='investment')
 then raise exception 'equipment_purchase_not_linked'; end if;
 v_proposal:=jsonb_build_object('model',p_model,'cost',p_cost,'date',p_date,'reason',v_note);
 if u.purchase_metadata_proposal is not distinct from v_proposal then
 return jsonb_build_object('changed',false,'unitId',u.id,'proposal',v_proposal); end if;
 if u.updated_at is distinct from p_expected_updated_at then raise exception 'equipment_metadata_stale'; end if;
 update public.vacleaner_equipment_units set purchase_metadata_proposal=v_proposal,updated_at=clock_timestamp() where id=u.id;
 insert into public.vacleaner_equipment_unit_events(unit_id,action,from_status,to_status,actor_id,note)
 values(u.id,'metadata_updated',u.status,u.status,p_actor_id,jsonb_build_object('kind','linked_purchase_proposal','previousProposal',u.purchase_metadata_proposal,'proposal',v_proposal,'recordedModel',u.physical_model,'recordedCost',u.purchase_cost,'recordedDate',u.purchased_on)::text);
 return jsonb_build_object('changed',true,'unitId',u.id,'proposal',v_proposal);
end;
$$;
revoke all on function public.vacleaner_admin_propose_equipment_metadata(uuid,text,integer,date,text,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_propose_equipment_metadata(uuid,text,integer,date,text,timestamptz,uuid) to service_role;
commit;
