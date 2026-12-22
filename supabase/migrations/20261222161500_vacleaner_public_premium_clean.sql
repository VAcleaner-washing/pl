-- Public Premium Clean activation. Keep existing edited tariff values and historical bookings.
-- Deploy before public frontend/API exposure; old API remains fail closed until updated.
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
    'adminOnly', false,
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
 if prior #> '{products,puzzi_sc2_abir,adminOnly}' is distinct from 'true'::jsonb then
   raise exception 'premium_clean_activation_precondition';
 end if;
 update public.vacleaner_settings set value=value, updated_at=now() where key='catalog'
 returning value::jsonb into strict updated;
 if updated is distinct from jsonb_set(prior,'{products,puzzi_sc2_abir,adminOnly}','false'::jsonb,false) then
   raise exception 'premium_clean_activation_drift';
 end if;
end;
$$;

-- The earlier independent Puzzi+Jimmy+ABIR trigger is intentionally left intact.
drop trigger vacleaner_block_public_puzzi_sc2_abir_v1 on public.vacleaner_bookings;
commit;
