-- REVIEW ONLY: not a production migration. Generate migration via repository workflow.
-- Existing booking functions and inventory capacity remain untouched.
begin;
alter table public.vacleaner_equipment_units
  add column purchase_cost integer check (purchase_cost between 1 and 10000000),
  add column purchased_on date,
  add column purchase_source text check (purchase_source in ('legacy_baseline','recorded_purchase'));
alter table public.vacleaner_equipment_units
  add constraint vacleaner_unit_purchase_consistency check (
    (purchase_cost is null and purchase_source is null and purchased_on is null)
    or (purchase_cost is not null and purchase_source is not null
        and (purchase_source <> 'recorded_purchase' or purchased_on is not null))
  );
alter table public.vacleaner_expenses
  add column equipment_unit_id uuid references public.vacleaner_equipment_units(id) on delete restrict;
alter table public.vacleaner_expenses
  add constraint vacleaner_expense_equipment_link_check check (
    equipment_unit_id is null or (category = 'equipment' and cost_type = 'investment')
  );
create unique index vacleaner_expenses_active_unit_purchase_idx
  on public.vacleaner_expenses(equipment_unit_id)
  where equipment_unit_id is not null and archived_at is null;
-- Backfill must be separately reconciled against legacy baseline counts and totals.
-- Do not infer acquisition dates from unit creation timestamps.
-- Do not create historical cash expenses from baseline estimates.
-- Do not apply until atomic acquisition/correction RPC, authorization, finance
-- deduplication, staging rollback tests and legacy client compatibility are verified.
rollback;
