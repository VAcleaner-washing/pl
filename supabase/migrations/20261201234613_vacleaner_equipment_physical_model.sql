alter table public.vacleaner_equipment_units add column physical_model text;
alter table public.vacleaner_equipment_units add constraint vacleaner_equipment_physical_model_check check (physical_model is null or (length(btrim(physical_model)) between 1 and 100 and physical_model=btrim(physical_model)));
comment on column public.vacleaner_equipment_units.physical_model is 'Physical model label independent of canonical booking resource_code.';
update public.vacleaner_equipment_units set physical_model=case resource_code when 'puzzi' then 'Kärcher Puzzi 8/1' when 'sc2' then 'Kärcher SC 2 Deluxe' when 'abir' then 'ABIR WD8' end where physical_model is null and resource_code in ('puzzi','sc2','abir');
