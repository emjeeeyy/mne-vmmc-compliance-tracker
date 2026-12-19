-- HANDOFF row 41. 20260930000000_change_requests.sql made the change_requests table but never switched row-level security on,
-- unlike every other table. The live database already has it on (checked 9 and 19 December 2026), so on the live site this
-- changes nothing; a database built fresh from these scripts would have let the public Supabase key read the requests (names of
-- fields, old and new values, reasons). Enabling it twice is harmless, so this is safe to run anywhere.
--
-- RLS enabled, no policies: only the service-role key (used exclusively by the NestJS backend) can reach the table.
alter table change_requests enable row level security;
