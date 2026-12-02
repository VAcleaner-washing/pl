-- REVIEW ONLY. Requires acquisition schema and explicit approval of estimated historical unit costs.
begin;
do $review$
declare r record; n integer;
begin
 for r in select * from (values ('puzzi',2,24000),('sc2',2,6500),('abir',2,5000)) as v(code,qty,cost)
 loop
  select count(*) into n from public.vacleaner_equipment_units where resource_code=r.code and unit_number between 1 and r.qty;
  if n<>r.qty then raise exception 'historical unit count mismatch: %',r.code; end if;
  if exists(select 1 from public.vacleaner_equipment_units where resource_code=r.code and unit_number between 1 and r.qty and purchase_source is not null and (purchase_source is distinct from 'legacy_baseline' or purchase_cost is distinct from r.cost)) then raise exception 'historical acquisition conflict: %',r.code; end if;
  update public.vacleaner_equipment_units set purchase_cost=r.cost,purchase_source='legacy_baseline'
  where resource_code=r.code and unit_number between 1 and r.qty and purchase_source is null and purchase_cost is null and purchased_on is null;
 end loop;
end
$review$;
select resource_code,count(*) as units,sum(purchase_cost) as historical_known_cost,sum(purchase_cost) filter(where status<>'retired') as active_known_cost from public.vacleaner_equipment_units group by resource_code;
-- All jimmy resource units excluded: BX 7 Pro and JV35 require explicit expense reconciliation. No expenses inserted.
rollback;
