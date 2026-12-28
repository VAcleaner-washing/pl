-- Exact availability: preserve tariffs, status transitions, locks, and existing grants.
begin;

create or replace function public.vacleaner_apply_reservation(
  p_booking_id uuid,
  p_start_date date,
  p_return_date date,
  p_pickup_window text,
  p_return_window text,
  p_start_at timestamptz,
  p_end_at timestamptz,
  p_rental_days integer,
  p_resources jsonb,
  p_target_status text,
  p_hold_expires_at timestamptz default null
)
returns public.vacleaner_bookings
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_booking public.vacleaner_bookings%rowtype;
  v_resource record;
  v_capacity integer;
  v_reserved integer;
  v_now timestamptz := pg_catalog.now();
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));

  select * into v_booking
    from public.vacleaner_bookings
   where id = p_booking_id
   for update;
  if not found then raise exception 'booking_not_found'; end if;

  if p_target_status not in ('pending','waiting_payment','confirmed','issued') then
    raise exception 'invalid_target_status';
  end if;
  if p_pickup_window not in ('morning','evening') or p_return_window not in ('morning','evening') then
    raise exception 'invalid_window';
  end if;
  if p_return_date < p_start_date or p_rental_days < 1 or p_rental_days > 14 or p_end_at <= p_start_at then
    raise exception 'invalid_rental_period';
  end if;
  if p_resources is null or jsonb_typeof(p_resources) <> 'array' or jsonb_array_length(p_resources) < 1 then
    raise exception 'invalid_resources';
  end if;
  if p_target_status = 'waiting_payment' and p_hold_expires_at is null then
    raise exception 'invalid_hold';
  end if;

  -- Preserve the established tariff/window validation, but allocate inventory
  -- using exact UTC-encoded business-clock instants, not half-day labels.
  if p_start_date is null or p_return_date is null or p_start_at is null or p_end_at is null or p_end_at <= p_start_at
     or (p_start_at at time zone 'UTC')::date <> p_start_date
     or (p_end_at at time zone 'UTC')::date <> p_return_date then
    raise exception 'invalid_rental_period';
  end if;
  if public.vacleaner_slot_index(p_return_date,p_return_window) <= public.vacleaner_slot_index(p_start_date,p_pickup_window) then
    raise exception 'invalid_rental_period';
  end if;
  -- Pending requests do not hold inventory.
  if p_target_status <> 'pending' then
    for v_resource in
      select r.resource_code, sum(r.quantity)::integer as quantity
        from jsonb_to_recordset(p_resources) as r(resource_code text, quantity integer)
       where r.resource_code is not null and r.quantity > 0
       group by r.resource_code
    loop
      select i.capacity into v_capacity
        from public.vacleaner_inventory i
       where i.resource_code = v_resource.resource_code
         and i.active = true
       for share;
      if v_capacity is null then raise exception 'inventory_missing:%', v_resource.resource_code; end if;

      -- A bad active row fails closed instead of fabricating free capacity.
      if exists (
        select 1 from public.vacleaner_booking_resources br
        join public.vacleaner_bookings b on b.id = br.booking_id
        where br.resource_code = v_resource.resource_code and b.id <> p_booking_id
          and (b.status in ('confirmed','issued')
               or (b.status = 'waiting_payment' and b.hold_expires_at > v_now))
          and (b.start_at is null or b.end_at is null or b.end_at <= b.start_at)
      ) then raise exception 'inventory_conflict:%:invalid_period', v_resource.resource_code; end if;

      -- Sweep timestamps clipped to the candidate interval. Group simultaneous
      -- starts/returns so an exact handoff is not counted twice.
      with active as (
        select greatest(b.start_at,p_start_at) as starts,
               least(b.end_at,p_end_at) as ends,
               br.quantity as quantity
          from public.vacleaner_booking_resources br
          join public.vacleaner_bookings b on b.id = br.booking_id
         where br.resource_code = v_resource.resource_code and b.id <> p_booking_id
           and (b.status in ('confirmed','issued')
                or (b.status = 'waiting_payment' and b.hold_expires_at > v_now))
           and b.start_at < p_end_at and b.end_at > p_start_at
      ), events as (
        select starts as moment, quantity as delta from active
        union all select ends, -quantity from active
      ), grouped as (
        select moment, sum(delta) as delta from events group by moment
      ), running as (
        select sum(delta) over(order by moment) as reserved from grouped
      )
      select coalesce(max(reserved),0)::integer into v_reserved from running;

      if v_reserved + v_resource.quantity > v_capacity then
        raise exception 'inventory_conflict:%:exact_time', v_resource.resource_code;
      end if;
    end loop;
  end if;

  update public.vacleaner_bookings
     set start_date = p_start_date,
         return_date = p_return_date,
         pickup_window = p_pickup_window,
         return_window = p_return_window,
         start_at = p_start_at,
         end_at = p_end_at,
         rental_days = p_rental_days,
         status = p_target_status,
         hold_expires_at = case when p_target_status = 'waiting_payment' then p_hold_expires_at else null end,
         prepayment_paid = case when p_target_status = 'confirmed' then true else prepayment_paid end,
         prepayment_paid_at = case when p_target_status = 'confirmed' then coalesce(prepayment_paid_at,v_now) else prepayment_paid_at end,
         confirmed_at = case when p_target_status = 'confirmed' then coalesce(confirmed_at,v_now) else confirmed_at end,
         issued_at = case when p_target_status = 'issued' then coalesce(issued_at,v_now) else issued_at end,
         updated_at = v_now
   where id = p_booking_id
   returning * into v_booking;

  delete from public.vacleaner_booking_resources where booking_id = p_booking_id;
  insert into public.vacleaner_booking_resources(booking_id,resource_code,quantity)
  select p_booking_id, r.resource_code, sum(r.quantity)::integer
    from jsonb_to_recordset(p_resources) as r(resource_code text, quantity integer)
   where r.resource_code is not null and r.quantity > 0
   group by r.resource_code;

  return v_booking;
end;
$function$;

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
  v_now_exact timestamptz;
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
    v_now_exact := (pg_catalog.now() at time zone 'Europe/Kyiv') at time zone 'UTC';
    if exists (
      select 1 from public.vacleaner_booking_resources br
      join public.vacleaner_bookings b on b.id=br.booking_id
      where br.resource_code=v_unit.resource_code
        and (b.status in ('confirmed','issued') or
          (b.status='waiting_payment' and b.hold_expires_at>pg_catalog.now()))
        and (b.start_at is null or b.end_at is null or b.end_at<=b.start_at)
    ) then raise exception 'equipment_reserved_overlap:%:invalid_period',v_unit.resource_code; end if;
    with active as (
      select greatest(b.start_at,v_now_exact) as starts,
        -- An overdue, still-issued unit has no verified return time. For
        -- capacity reduction only, reserve it until completion instead of
        -- inventing a near-term handoff. Non-overdue bookings keep exact ends.
        case when b.status='issued' and b.end_at<=v_now_exact then 'infinity'::timestamptz
             else b.end_at end as ends,
        br.quantity as quantity
      from public.vacleaner_booking_resources br
      join public.vacleaner_bookings b on b.id=br.booking_id
      where br.resource_code=v_unit.resource_code
        and (b.status in ('confirmed','issued') or
          (b.status='waiting_payment' and b.hold_expires_at>pg_catalog.now()))
    ), events as (
      select starts as moment,quantity as delta from active where ends>starts
      union all select ends,-quantity from active where ends>starts
    ), grouped as (
      select moment,sum(delta) as delta from events group by moment
    ), running as (
      select sum(delta) over(order by moment) as reserved from grouped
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

commit;
