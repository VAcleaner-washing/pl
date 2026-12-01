-- REVIEW ONLY; depends on acquisition schema. No production execution.
begin;
create function public.vacleaner_guard_linked_equipment_expense()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
 if old.equipment_unit_id is not null then
   if tg_op = 'DELETE' then raise exception 'linked_acquisition_requires_correction'; end if;
   if new.equipment_unit_id is distinct from old.equipment_unit_id
      or new.amount is distinct from old.amount
      or new.spent_on is distinct from old.spent_on
      or new.category is distinct from old.category
      or new.cost_type is distinct from old.cost_type
      or new.archived_at is distinct from old.archived_at
      or new.archived_by is distinct from old.archived_by
      or new.vendor is distinct from old.vendor
      or new.note is distinct from old.note then
      raise exception 'linked_acquisition_requires_correction';
   end if;
 elsif tg_op = 'UPDATE' and new.equipment_unit_id is not null then
   raise exception 'existing_expense_requires_reconciliation';
 end if;
 if tg_op = 'DELETE' then return old; end if;
 return new;
end;
$$;
create trigger vacleaner_guard_linked_equipment_expense
before update or delete on public.vacleaner_expenses
for each row execute function public.vacleaner_guard_linked_equipment_expense();
-- Deliberately fail closed until a dedicated audited correction/reconciliation
-- transaction is implemented. Ordinary unlinked expense updates remain allowed.
-- API must map the exception to a visible conflict, not report success.
-- Payback: baseline/imported capital + investment ledger (linked purchases once).
-- Active fleet acquisition value: sum unit purchase_cost excluding retired.
-- Operating profit: rental/delivery operating revenue less operating expenses;
-- investment cash outflow is reported separately, not deducted twice.
-- Never match legacy expenses to assets solely by amount or free-text notes.
rollback;
