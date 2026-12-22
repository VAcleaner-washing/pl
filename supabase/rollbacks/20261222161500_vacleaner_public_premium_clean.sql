-- Explicit rollback only: disable public Premium activation; never delete bookings.
begin;
create or replace function public.vacleaner_keep_puzzi_sc2_abir_v1()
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


do $$
declare
 prior jsonb;
 updated jsonb;
begin
 select value::jsonb into strict prior from public.vacleaner_settings where key='catalog' for update;
 if prior #> '{products,puzzi_sc2_abir,adminOnly}' is distinct from 'false'::jsonb then
   raise exception 'premium_clean_rollback_precondition';
 end if;
 update public.vacleaner_settings set value=value, updated_at=now() where key='catalog'
 returning value::jsonb into strict updated;
 if updated is distinct from jsonb_set(prior,'{products,puzzi_sc2_abir,adminOnly}','true'::jsonb,false) then
   raise exception 'premium_clean_rollback_drift';
 end if;
end;
$$;

-- Block new public rows or changing a different booking into public Premium.
-- Existing public Premium bookings must remain editable, even if the edit
-- repeats product_code and source in the same patch.
create or replace function public.vacleaner_block_public_puzzi_sc2_abir_v1()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.product_code = 'puzzi_sc2_abir' and new.source = 'vacleaner_website' then
    if tg_op = 'INSERT' then
      raise exception 'admin_only_product' using errcode = 'P0001';
    end if;
    if old.product_code is distinct from new.product_code or old.source is distinct from new.source then
      raise exception 'admin_only_product' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.vacleaner_block_public_puzzi_sc2_abir_v1() from public, anon, authenticated;
grant execute on function public.vacleaner_block_public_puzzi_sc2_abir_v1() to service_role;
create trigger vacleaner_block_public_puzzi_sc2_abir_v1
before insert or update of product_code, source on public.vacleaner_bookings
for each row execute function public.vacleaner_block_public_puzzi_sc2_abir_v1();
commit;
