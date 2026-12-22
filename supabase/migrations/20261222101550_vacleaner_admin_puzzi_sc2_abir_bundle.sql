-- Admin-only Puzzi + SC 2 + ABIR: editable owner-approved daily and full weekend tariff.
-- Apply only after isolated QA, independent review and owner release approval.
begin;

create function public.vacleaner_keep_puzzi_sc2_abir_v1()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  catalog jsonb;
  nozzle_requires jsonb;
  prices jsonb;
  price_key text;
begin
  if new.key <> 'catalog' then return new; end if;
  catalog := new.value::jsonb;
  -- Production raw settings omit the compatibility array; the Edge merges canonical defaults.
  nozzle_requires := coalesce(catalog #> '{extras,premium_nozzles,requires}',
    '["sc2","combo","general","ideal_windows","elite"]'::jsonb);
  if jsonb_typeof(catalog -> 'products') is distinct from 'object'
    or jsonb_typeof(catalog #> '{extras,premium_nozzles}') is distinct from 'object'
    or jsonb_typeof(nozzle_requires) is distinct from 'array' then
    raise exception 'invalid_admin_bundle_catalog';
  end if;
  prices := catalog #> '{products,puzzi_sc2_abir}';
  -- PostgreSQL fires BEFORE INSERT before checking ON CONFLICT. Leave omitted
  -- SKU absent on the insert path so the update trigger can recover OLD prices.
  if prices is null and tg_op = 'INSERT' then return new; end if;
  if prices is null and tg_op = 'UPDATE' then
    prices := old.value::jsonb #> '{products,puzzi_sc2_abir}';
  end if;
  prices := coalesce(prices, '{"weekday":1700,"weekend":1800,"saturdaySunday":2900}'::jsonb);
  foreach price_key in array array['weekday','weekend','saturdaySunday'] loop
    if jsonb_typeof(prices -> price_key) is distinct from 'number'
      or (prices ->> price_key)::numeric not between 0 and 100000
      or trunc((prices ->> price_key)::numeric) <> (prices ->> price_key)::numeric then
      raise exception 'invalid_admin_bundle_price';
    end if;
  end loop;
  catalog := jsonb_set(catalog, '{products,puzzi_sc2_abir}', jsonb_build_object(
    'label', 'Premium Clean',
    'shortLabel', 'Premium Clean',
    'category', 'Комплект',
    'description', 'Миючий Puzzi + пароочисник SC 2 + робот для вікон.',
    'weekday', prices -> 'weekday',
    'weekend', prices -> 'weekend',
    'saturdaySunday', prices -> 'saturdaySunday',
    'resources', jsonb_build_object('puzzi', 1, 'sc2', 1, 'abir', 1),
    'depositGroup', 'general',
    'imageKeys', to_jsonb(array['puzzi','sc2','abir']::text[]),
    'adminOnly', true,
    'aliases', to_jsonb(array['Premium Clean','Puzzi + SC 2 + робот','Puzzi + SC 2 + ABIR']::text[])
  ), true);
  if not (nozzle_requires ? 'puzzi_sc2_abir') then
    catalog := jsonb_set(catalog, '{extras,premium_nozzles,requires}', nozzle_requires || '["puzzi_sc2_abir"]'::jsonb, true);
  end if;
  new.value := catalog;
  return new;
end;
$$;

revoke all on function public.vacleaner_keep_puzzi_sc2_abir_v1() from public, anon, authenticated;
grant execute on function public.vacleaner_keep_puzzi_sc2_abir_v1() to service_role;
create trigger vacleaner_keep_puzzi_sc2_abir_v1
before insert or update of value on public.vacleaner_settings
for each row execute function public.vacleaner_keep_puzzi_sc2_abir_v1();

-- A genuine new catalog insert (not an upsert conflict) still receives defaults.
-- AFTER INSERT runs only if the insert actually succeeded, never on DO UPDATE.
create function public.vacleaner_seed_puzzi_sc2_abir_after_insert_v1()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.key = 'catalog' and new.value::jsonb #> '{products,puzzi_sc2_abir}' is null then
    update public.vacleaner_settings set value=value where key='catalog';
  end if;
  return null;
end;
$$;
revoke all on function public.vacleaner_seed_puzzi_sc2_abir_after_insert_v1() from public, anon, authenticated;
grant execute on function public.vacleaner_seed_puzzi_sc2_abir_after_insert_v1() to service_role;
create trigger vacleaner_seed_puzzi_sc2_abir_after_insert_v1
after insert on public.vacleaner_settings
for each row execute function public.vacleaner_seed_puzzi_sc2_abir_after_insert_v1();

-- Preserve the existing independent admin-only trigger for Puzzi + Jimmy + ABIR.
create function public.vacleaner_block_public_puzzi_sc2_abir_v1()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.product_code = 'puzzi_sc2_abir' and new.source = 'vacleaner_website' then
    raise exception 'admin_only_product' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.vacleaner_block_public_puzzi_sc2_abir_v1() from public, anon, authenticated;
grant execute on function public.vacleaner_block_public_puzzi_sc2_abir_v1() to service_role;
create trigger vacleaner_block_public_puzzi_sc2_abir_v1
before insert or update of product_code, source on public.vacleaner_bookings
for each row execute function public.vacleaner_block_public_puzzi_sc2_abir_v1();

-- Seed exactly one existing catalog row, fail atomically on a collision or any drift to
-- another product / extra / other setting. The existing old admin-only trigger also runs.
do $$
declare
  prior jsonb;
  updated jsonb;
  restored jsonb;
begin
  select value::jsonb into strict prior
  from public.vacleaner_settings where key='catalog' for update;
  if prior #> '{products,puzzi_sc2_abir}' is not null
    or coalesce((prior #> '{extras,premium_nozzles,requires}') ? 'puzzi_sc2_abir',false) then
    raise exception 'admin_bundle_already_exists';
  end if;
  update public.vacleaner_settings
  set value=value, updated_at=now() where key='catalog'
  returning value::jsonb into strict updated;
  restored := updated #- '{products,puzzi_sc2_abir}';
  if prior #> '{extras,premium_nozzles,requires}' is null then
    restored := restored #- '{extras,premium_nozzles,requires}';
  else
    restored := jsonb_set(restored,'{extras,premium_nozzles,requires}',
      (restored #> '{extras,premium_nozzles,requires}') - 'puzzi_sc2_abir',false);
  end if;
  if restored is distinct from prior
    or updated #>> '{products,puzzi_sc2_abir,weekday}' is distinct from '1700'
    or updated #>> '{products,puzzi_sc2_abir,weekend}' is distinct from '1800'
    or updated #>> '{products,puzzi_sc2_abir,saturdaySunday}' is distinct from '2900' then
    raise exception 'admin_bundle_catalog_drift';
  end if;
end;
$$;
commit;
