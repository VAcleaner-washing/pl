-- Staging review only. No booking resource, status or expense changes.
begin;
alter table public.vacleaner_equipment_units add column if not exists physical_model text;
alter table public.vacleaner_equipment_units add constraint vacleaner_equipment_physical_model_check check (physical_model is null or (length(btrim(physical_model)) between 1 and 100));
comment on column public.vacleaner_equipment_units.physical_model is 'Physical manufacturer/model; resource_code remains the canonical interchangeable rental resource.';
-- Validate independent model identity without changing capacity.
update public.vacleaner_equipment_units set physical_model='BX 7 Pro' where resource_code='jimmy' and unit_number=1;
update public.vacleaner_equipment_units set physical_model='Jimmy JV35' where resource_code='jimmy' and unit_number=2;
update public.vacleaner_equipment_units set physical_model='Jimmy JV35' where resource_code='jimmy' and unit_number=3;
select resource_code,physical_model,status,count(*) from public.vacleaner_equipment_units group by 1,2,3 order by 1,2,3;
rollback;
