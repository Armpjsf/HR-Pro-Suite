-- Force a password change on first login for accounts created with a temporary / HR-chosen password.
-- Additive and idempotent. Existing accounts default to false (not forced).
alter table public.users add column if not exists must_change_password boolean not null default false;
alter table public.users add column if not exists password_changed_at timestamptz;

-- OPTIONAL, run manually after review: force a change for everyone still on a known default password
-- cannot be detected from hashes in SQL. Use the app-side check instead (see DEPLOY.md), or force all:
--   update public.users set must_change_password = true where role <> 'admin';
