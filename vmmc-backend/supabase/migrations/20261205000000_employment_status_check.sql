-- employees.employment_status is one of two values, ACTIVE or INACTIVE.
--
-- Why: it was a free-text column. An approved change request could write "On leave" (or anything typed), and every report,
-- the nightly scan and the sign-in check test for exactly 'ACTIVE', so that person silently vanished from all of them (found in
-- the 3 Dec 2026 review). The application now refuses any other value (common/employment-status.ts), and this constraint makes
-- the database refuse it too, for anything that does not go through the application.
--
-- OPTIONAL and NOT applied automatically. The application works without it.
--
-- Run order:
--   1. Run this file. The constraint is added NOT VALID: it is enforced for every new insert and update from now on, but old
--      rows are not scanned, so it cannot fail because of history.
--   2. Run the read-only check below. Every row it returns is a person whose stored status is not ACTIVE or INACTIVE. They
--      cannot sign in (anything other than ACTIVE is treated as not active), so decide with HR whether each is really Active
--      or Inactive and fix it first.
--
--        select employee_id, full_name, employment_status
--        from employees
--        where employment_status is null or employment_status not in ('ACTIVE', 'INACTIVE');
--
--   3. When that returns no rows, validate the old data once:
--
--        alter table employees validate constraint employees_employment_status_check;
--
-- "On Leave" is deliberately not allowed yet: the client has not said what a person on leave should receive (open question in
-- docs/HANDOFF.md). When they do, add it to common/employment-status.ts and to this list in the same change.

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'employees_employment_status_check'
  ) then
    alter table employees
      add constraint employees_employment_status_check
      check (employment_status in ('ACTIVE', 'INACTIVE')) not valid;
  end if;
end
$$;
