begin;
-- Repair is a single atomic administrative action, optionally including an
-- actual operating expense. Existing reservation locking remains authoritative.
create or replace function public.vacleaner_admin_set_equipment_unit_status(
  p_unit_id uuid, p_status text, p_note text, p_actor_id uuid
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_unit public.vacleaner_equipment_units%rowtype;
  v_inventory public.vacleaner_inventory%rowtype;
  v_current_ready integer;
  v_next_ready integer;
  v_peak integer;
  v_now_slot bigint;
  v_note text := pg_catalog.left(pg_catalog.btrim(coalesce(p_note,'')),300);
begin
  if p_unit_id is null or p_actor_id is null or p_status is null or p_status not in ('ready','repair','retired') then
    raise exception 'invalid_equipment_change';
  end if;
  if not exists(select 1 from public.admin_users where user_id=p_actor_id) then raise exception 'forbidden'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
  select * into v_unit from public.vacleaner_equipment_units where id=p_unit_id for update;
  if not found then raise exception 'equipment_unit_not_found'; end if;
  if v_unit.status='retired' and p_status<>'retired' then raise exception 'equipment_unit_retired'; end if;
  select * into v_inventory from public.vacleaner_inventory
    where resource_code=v_unit.resource_code and active=true for update;
  if not found then raise exception 'equipment_inventory_missing'; end if;
  select count(*)::integer into v_current_ready from public.vacleaner_equipment_units
    where resource_code=v_unit.resource_code and status='ready';
  if v_current_ready<>v_inventory.capacity then raise exception 'equipment_inventory_mismatch'; end if;
  if v_unit.status=p_status then
    return jsonb_build_object('changed',false,'resourceCode',v_unit.resource_code,
      'unitId',v_unit.id,'capacity',v_inventory.capacity,'status',v_unit.status);
  end if;
  v_next_ready := v_current_ready +
    case when p_status='ready' then 1 else 0 end -
    case when v_unit.status='ready' then 1 else 0 end;

  if v_next_ready<v_current_ready then
    -- Do not reduce supply below ANY live concurrent issued/confirmed/held demand.
    -- Late issued returns remain reserved until their booking is completed.
    v_now_slot := public.vacleaner_slot_index(
      (pg_catalog.now() at time zone 'Europe/Kyiv')::date,'morning'
    );
    with active as (
      select
        greatest(
          public.vacleaner_slot_index(b.start_date,b.pickup_window),v_now_slot
        ) as start_slot,
        case when b.status='issued' then greatest(
          public.vacleaner_slot_index(b.return_date,b.return_window),v_now_slot+1
        ) else public.vacleaner_slot_index(b.return_date,b.return_window) end as end_slot,
        br.quantity as quantity
      from public.vacleaner_booking_resources br
      join public.vacleaner_bookings b on b.id=br.booking_id
      where br.resource_code=v_unit.resource_code
        and (b.status in ('confirmed','issued') or
          (b.status='waiting_payment' and b.hold_expires_at>pg_catalog.now()))
    ), events as (
      select start_slot as slot,quantity as change from active where end_slot>start_slot
      union all
      select end_slot as slot,-quantity as change from active where end_slot>start_slot
    ), by_slot as (
      select slot,sum(change) as change from events group by slot
    ), running as (
      select sum(change) over(order by slot) as reserved from by_slot
    )
    select coalesce(max(reserved),0)::integer into v_peak from running;
    if v_peak>v_next_ready then
      raise exception 'equipment_reserved_overlap:%:%',v_unit.resource_code,v_peak;
    end if;
  end if;

  update public.vacleaner_equipment_units
    set status=p_status,note=v_note,updated_at=now() where id=p_unit_id;
  update public.vacleaner_inventory set capacity=v_next_ready,updated_at=now()
    where resource_code=v_unit.resource_code;
  insert into public.vacleaner_equipment_unit_events(
    unit_id,action,from_status,to_status,actor_id,note
  ) values(p_unit_id,'status_change',v_unit.status,p_status,p_actor_id,v_note);
  return jsonb_build_object('changed',true,'resourceCode',v_unit.resource_code,
    'unitId',v_unit.id,'capacity',v_next_ready,'status',p_status);
end;
$$;

create function public.vacleaner_admin_start_equipment_repair(
 p_unit_id uuid,p_request_id uuid,p_note text,p_cost integer,p_spent_on date,p_vendor text,p_actor_id uuid
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 u public.vacleaner_equipment_units%rowtype;
 ev public.vacleaner_equipment_unit_events%rowtype;
 v_note text:=left(btrim(coalesce(p_note,'')),300);
 v_vendor text:=left(btrim(coalesce(p_vendor,'')),120);
 v_payload text;
 v_status jsonb;
begin
 if p_actor_id is null or not exists(select 1 from public.admin_users where user_id=p_actor_id) then raise exception 'forbidden'; end if;
 if p_unit_id is null or p_request_id is null or length(v_note)=0
   or (p_cost is null and p_spent_on is not null)
   or (p_cost is not null and (p_cost not between 1 and 10000000 or p_spent_on is null or p_spent_on>(now() at time zone 'Europe/Kyiv')::date))
 then raise exception 'invalid_equipment_repair'; end if;
 v_payload:=jsonb_build_object('reason',v_note,'cost',p_cost,'spentOn',p_spent_on,'vendor',v_vendor,
 'expenseId',case when p_cost is not null then p_request_id else null end)::text;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
 select * into u from public.vacleaner_equipment_units where id=p_unit_id for update;
 if not found then raise exception 'equipment_unit_not_found'; end if;
 select * into ev from public.vacleaner_equipment_unit_events where id=p_request_id for update;
 if found then
   if ev.unit_id<>u.id or ev.action<>'repair_recorded' or ev.note<>v_payload then raise exception 'equipment_repair_conflict'; end if;
   return jsonb_build_object('changed',false,'unitId',u.id,'status',u.status,'expenseId',case when p_cost is not null then p_request_id else null end);
 end if;
 if u.status<>'ready' then raise exception 'equipment_repair_conflict'; end if;
 -- The existing status RPC enforces booking capacity and logs the transition.
 v_status:=public.vacleaner_admin_set_equipment_unit_status(u.id,'repair',v_note,p_actor_id);
 if p_cost is not null then
   insert into public.vacleaner_expenses(id,spent_on,amount,category,cost_type,vendor,note,created_by,updated_by)
   values(p_request_id,p_spent_on,p_cost,'repair','operating',v_vendor,
   left(coalesce(u.physical_model,u.resource_code)||' №'||u.unit_number::text||': '||v_note,450)||E'\n[[VAC_EQUIPMENT:'||u.resource_code||']]',p_actor_id,p_actor_id);
 end if;
 insert into public.vacleaner_equipment_unit_events(id,unit_id,action,from_status,to_status,actor_id,note)
 values(p_request_id,u.id,'repair_recorded','ready','repair',p_actor_id,v_payload);
 return v_status||jsonb_build_object('expenseId',case when p_cost is not null then p_request_id else null end);
end;
$$;
revoke all on function public.vacleaner_admin_start_equipment_repair(uuid,uuid,text,integer,date,text,uuid) from public,anon,authenticated;
grant execute on function public.vacleaner_admin_start_equipment_repair(uuid,uuid,text,integer,date,text,uuid) to service_role;

commit;
