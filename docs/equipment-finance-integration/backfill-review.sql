-- Read-only preflight. No writes, no invented purchase dates.
begin transaction read only;
select key,value from public.vacleaner_settings where key='equipment_baselines';
select id,resource_code,unit_number,status,created_at,purchase_cost,purchased_on,purchase_source
from public.vacleaner_equipment_units order by resource_code,unit_number;
select id,spent_on,amount,category,cost_type,vendor,note,equipment_unit_id
from public.vacleaner_expenses
where archived_at is null and category in ('equipment','improvement')
order by spent_on,id;
-- Review expected historical quantities and estimates against physical identities.
with expected(resource_code,qty,estimated_cost) as (
 values ('puzzi',2,24000),('sc2',2,6500),('jimmy',2,4500),('abir',2,5000)
)
select e.*,count(u.id) as physical_count,
 count(u.id) filter(where u.status='retired') as retired_count,
 count(u.id) filter(where u.purchase_cost is not null) as priced_count
from expected e left join public.vacleaner_equipment_units u using(resource_code)
group by e.resource_code,e.qty,e.estimated_cost order by e.resource_code;
-- Jimmy #3 already exists. Do not call add_unit again.
select id,resource_code,unit_number,status,purchase_cost
from public.vacleaner_equipment_units
where id='a88de598-79c7-4a65-a61d-8c66bc5f1e8b';
-- Apply only after schema migration in staging. Approve exact UUID-to-cost mapping
-- and reconcile historical equipment expenses before writing any baseline.
-- Historical estimates have null purchased_on and no new expense.
-- New Jimmy requires actual purchase date and confirmation of no duplicate expense.
rollback;
