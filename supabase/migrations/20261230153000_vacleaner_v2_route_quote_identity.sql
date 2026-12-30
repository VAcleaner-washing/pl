-- Preserve only the route attached to the same v2 quote; a newly accepted
-- quote owns its route and must not inherit stale distance from the old one.
-- Keep reservation and booking edit in one transaction. Route backfill and
-- booking edits serialize on the booking row, in the same advisory-lock order
-- as the existing reservation authority; no new inventory or pricing rules.
create or replace function public.vacleaner_admin_edit_booking(
  p_booking_id uuid,
  p_expected_booking jsonb,
  p_patch jsonb,
  p_resources jsonb,
  p_hold_expires_at timestamptz
)
returns public.vacleaner_bookings
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_current public.vacleaner_bookings%rowtype;
  v_expected public.vacleaner_bookings%rowtype;
  v_patch public.vacleaner_bookings%rowtype;
  v_saved public.vacleaner_bookings%rowtype;
  v_old_delivery jsonb;
  v_expected_delivery jsonb;
  v_new_delivery jsonb;
  v_route_keys text[] := array['route_km','distance_source','pricing_distance_km','route_backfilled_at'];
  v_same_address boolean;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
  select * into v_current from public.vacleaner_bookings where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  v_expected := pg_catalog.jsonb_populate_record(null::public.vacleaner_bookings, p_expected_booking);
  v_patch := pg_catalog.jsonb_populate_record(null::public.vacleaner_bookings, p_patch);
  if v_expected.id is distinct from p_booking_id or v_current.status not in ('pending','waiting_payment','confirmed') then
    raise exception 'booking_edit_conflict';
  end if;

  -- Allow a route-only revision since the Edge read, never an unrelated edit.
  -- Typed records normalize timestamps and other PostgreSQL column values.
  v_old_delivery := coalesce(v_current.extras->'delivery','{}'::jsonb);
  v_expected_delivery := coalesce(v_expected.extras->'delivery','{}'::jsonb);
  if (to_jsonb(v_current) - array['updated_at','extras'])
       is distinct from (to_jsonb(v_expected) - array['updated_at','extras'])
     or (coalesce(v_current.extras,'{}'::jsonb) - 'delivery')
       is distinct from (coalesce(v_expected.extras,'{}'::jsonb) - 'delivery')
     or (v_old_delivery - v_route_keys) is distinct from (v_expected_delivery - v_route_keys) then
    raise exception 'booking_edit_conflict';
  end if;

  v_same_address := v_current.fulfillment = 'delivery' and v_patch.fulfillment = 'delivery'
    and lower(regexp_replace(regexp_replace(btrim(split_part(coalesce(v_current.fulfillment_address,''),' · ',1)), '\s+', ' ', 'g'), '\s*,\s*', ',', 'g'))
      = lower(regexp_replace(regexp_replace(btrim(split_part(coalesce(v_patch.fulfillment_address,''),' · ',1)), '\s+', ' ', 'g'), '\s*,\s*', ',', 'g'));
  -- For the same address, the locked canonical road/manual route takes
  -- precedence even when a stale editor submits another positive distance.
  if v_same_address
     and (coalesce(v_patch.extras->'delivery'->>'tariff_version','') <> '2'
          or (v_old_delivery->>'quote_id' is not distinct from v_patch.extras->'delivery'->>'quote_id'
              and v_old_delivery->>'tariff_version' = '2'))
     and v_old_delivery->>'distance_source' in ('road','road_city','manual_map')
     and coalesce(v_old_delivery->>'route_km','') ~ '^[0-9]+(\.[0-9]+)?$' then
    if (v_old_delivery->>'route_km')::numeric > 0 and (v_old_delivery->>'route_km')::numeric <= 500 then
      v_new_delivery := (coalesce(v_patch.extras->'delivery','{}'::jsonb) - v_route_keys)
         || (select coalesce(jsonb_object_agg(k,v),'{}'::jsonb) from jsonb_each(v_old_delivery) as kv(k,v) where k = any(v_route_keys));
      v_patch.extras := jsonb_set(v_patch.extras,'{delivery}',v_new_delivery);
    end if;
  end if;

  -- The existing inventory function reuses this transaction's advisory and
  -- row locks. Any update error rolls back the reservation too.
  v_saved := public.vacleaner_apply_reservation(
    p_booking_id,v_patch.start_date,v_patch.return_date,v_patch.pickup_window,
    v_patch.return_window,v_patch.start_at,v_patch.end_at,v_patch.rental_days,
    p_resources,v_current.status,p_hold_expires_at
  );
  update public.vacleaner_bookings set
    product_code=v_patch.product_code, product_label=v_patch.product_label,
    fulfillment=v_patch.fulfillment, fulfillment_address=v_patch.fulfillment_address,
    fulfillment_address_detail=v_patch.fulfillment_address_detail,
    customer_name=v_patch.customer_name, customer_phone=v_patch.customer_phone,
    customer_telegram=v_patch.customer_telegram, customer_instagram=v_patch.customer_instagram,
    preferred_contact=v_patch.preferred_contact, customer_comment=v_patch.customer_comment,
    source=v_patch.source, extras=v_patch.extras,
    base_amount=v_patch.base_amount, extras_amount=v_patch.extras_amount,
    delivery_amount=v_patch.delivery_amount, total_amount=v_patch.total_amount,
    prepayment_amount=v_patch.prepayment_amount, deposit_amount=v_patch.deposit_amount,
    admin_note=v_patch.admin_note, updated_at=clock_timestamp()
    where id=p_booking_id returning * into v_saved;
  return v_saved;
end;
$function$;

revoke all on function public.vacleaner_admin_edit_booking(uuid,jsonb,jsonb,jsonb,timestamptz) from public, anon, authenticated;
grant execute on function public.vacleaner_admin_edit_booking(uuid,jsonb,jsonb,jsonb,timestamptz) to service_role;
