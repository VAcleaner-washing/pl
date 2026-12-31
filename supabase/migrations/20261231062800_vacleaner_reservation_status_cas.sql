-- R6: an ordinary v4 status update must not revive a cancelled booking or
-- overwrite a newer edit between Edge read and the reservation transaction.
-- Keep the original authority for new bookings, atomic callers and the
-- independently authorized status-correction flow.
begin;

create function public.vacleaner_apply_reservation_if_current(
  p_booking_id uuid,
  p_expected_status text,
  p_expected_updated_at timestamptz,
  p_start_date date,
  p_return_date date,
  p_pickup_window text,
  p_return_window text,
  p_start_at timestamptz,
  p_end_at timestamptz,
  p_rental_days integer,
  p_resources jsonb,
  p_target_status text,
  p_hold_expires_at timestamptz
)
returns public.vacleaner_bookings
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_current public.vacleaner_bookings%rowtype;
begin
  -- Same lock order as the canonical authority. PostgreSQL holds both
  -- transaction locks until the delegated reservation commits or rolls back.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-slot-reservation-v1'));
  select * into v_current from public.vacleaner_bookings
    where id = p_booking_id for update;
  if not found
     or v_current.status is distinct from p_expected_status
     or v_current.updated_at is distinct from p_expected_updated_at then
    raise exception 'booking_edit_conflict';
  end if;

  return public.vacleaner_apply_reservation(
    p_booking_id,p_start_date,p_return_date,p_pickup_window,p_return_window,
    p_start_at,p_end_at,p_rental_days,p_resources,p_target_status,p_hold_expires_at
  );
end;
$function$;

revoke all on function public.vacleaner_apply_reservation_if_current(uuid,text,timestamptz,date,date,text,text,timestamptz,timestamptz,integer,jsonb,text,timestamptz) from public,anon,authenticated;
grant execute on function public.vacleaner_apply_reservation_if_current(uuid,text,timestamptz,date,date,text,text,timestamptz,timestamptz,integer,jsonb,text,timestamptz) to service_role;
commit;
