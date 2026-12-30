-- Apply in the isolated database before enabling delivery v2 there.
-- Serialize a new delivery calculation with changes to the same settings row.
create or replace function public.vacleaner_guard_delivery_quote_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  delivery jsonb := new.extras->'delivery';
  previous jsonb;
  active_policy jsonb;
  active_revision timestamptz;
begin
  if tg_op = 'UPDATE' then
    previous := old.extras->'delivery';
  end if;

  if previous->>'tariff_version' = '2' and new.fulfillment = 'delivery'
     and delivery->>'tariff_version' is distinct from '2' then
    raise exception using errcode = 'P0001', message = 'delivery_quote_refresh_required';
  end if;

  if delivery->>'tariff_version' = '2' and delivery->'quote_required' = 'true'::jsonb
     and (new.prepayment_paid is true or new.status in ('waiting_payment','confirmed','issued','completed')
          or new.extras #> '{prepayment_waiver,active}' = 'true'::jsonb) then
    raise exception using errcode = 'P0001', message = 'delivery_quote_required';
  end if;

  if delivery->>'tariff_version' = '2'
     and (tg_op = 'INSERT' or delivery->>'quote_id' is distinct from previous->>'quote_id'
          or previous->>'tariff_version' is distinct from '2') then
    select value->'deliveryZonesV2', updated_at into active_policy, active_revision
      from public.vacleaner_settings where key = 'delivery_fee' for share;
    if not found or active_revision is null or delivery->>'quote_id' is null or not (delivery ? 'quote_policy')
       or nullif(delivery->>'tariff_revision', '')::timestamptz is distinct from active_revision
       or delivery->'quote_policy' is distinct from coalesce(active_policy, 'null'::jsonb) then
      raise exception using errcode = 'P0001', message = 'delivery_quote_changed';
    end if;
    -- Keep the accepted revision and amount, and never publish the compare payload.
    new.extras := jsonb_set(new.extras, '{delivery}', delivery - 'quote_policy');
  end if;
  return new;
end;
$function$;

revoke all on function public.vacleaner_guard_delivery_quote_write() from public, anon, authenticated;
drop trigger if exists vacleaner_delivery_quote_write_guard on public.vacleaner_bookings;
create trigger vacleaner_delivery_quote_write_guard
before insert or update on public.vacleaner_bookings
for each row execute function public.vacleaner_guard_delivery_quote_write();

-- Two settings updates can fall within one JavaScript clock tick.
-- Give each changed policy a distinct revision while holding the settings-row lock.
create or replace function public.vacleaner_advance_delivery_policy_revision()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if new.key = 'delivery_fee'
     and (new.value->'deliveryZonesV2') is distinct from (old.value->'deliveryZonesV2') then
    new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  end if;
  return new;
end;
$function$;

revoke all on function public.vacleaner_advance_delivery_policy_revision() from public, anon, authenticated;
drop trigger if exists vacleaner_delivery_policy_revision on public.vacleaner_settings;
create trigger vacleaner_delivery_policy_revision
before update on public.vacleaner_settings
for each row execute function public.vacleaner_advance_delivery_policy_revision();
