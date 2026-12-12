-- First-level (manager) approval for OT and expense claims was recorded as a text tag
-- "[หัวหน้าอนุมัติ: name]" inside note/description, which an employee could type themselves.
-- Store it in real columns instead. Additive and idempotent; existing tags are backfilled.
alter table public.ot_records add column if not exists manager_approved_by text;
alter table public.ot_records add column if not exists manager_approved_at timestamptz;
alter table public.expense_claims add column if not exists manager_approved_by text;
alter table public.expense_claims add column if not exists manager_approved_at timestamptz;

update public.ot_records
   set manager_approved_by = substring(note from '\[หัวหน้าอนุมัติ: ([^\]]+)\]')
 where manager_approved_by is null and note like '%[หัวหน้าอนุมัติ:%';

update public.expense_claims
   set manager_approved_by = substring(description from '\[หัวหน้าอนุมัติ: ([^\]]+)\]')
 where manager_approved_by is null and description like '%[หัวหน้าอนุมัติ:%';
