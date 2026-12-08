-- Sign-up proves that the person reads the inbox on the staff list before any account exists (team decision,
-- 9 December 2026). Kept apart from the sign-in and password-reset codes, as those two are from each other, so a code
-- from one flow can never satisfy another. Adds one empty table; no existing row is touched.
create table if not exists signup_otps (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete cascade,
  otp_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  attempt_count int not null default 0,
  created_at timestamptz default now()
);

create index if not exists signup_otps_employee_id_idx on signup_otps(employee_id);

-- Only the backend reads it; with row level security on and no policy, nothing else can.
alter table signup_otps enable row level security;
grant select, insert, update, delete on signup_otps to service_role;
