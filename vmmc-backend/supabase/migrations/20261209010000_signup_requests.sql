-- Someone who is not on the staff list can ask to be added, and an administrator accepts or rejects (team decision,
-- 9 December 2026). Adds one empty table and lets a sign-up code belong to an address instead of a person. No existing
-- row is touched, and the code that ran before this keeps working.
alter table signup_otps alter column employee_id drop not null;
alter table signup_otps add column if not exists email text;
create index if not exists signup_otps_email_idx on signup_otps(email);

create table if not exists signup_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  full_name text not null,
  department_id uuid not null references departments(id),
  job_title text,
  birth_date date,              -- emptied when a request is rejected, with the three around it
  date_hired date,
  phone text,
  employment_type text not null check (employment_type in ('PERMANENT', 'COS')),
  status review_status not null default 'PENDING',
  reviewed_by uuid references employees(id),
  reviewed_at timestamptz,
  review_notes text,
  employee_id uuid references employees(id) on delete set null,   -- the record made when it was accepted
  created_at timestamptz not null default now()
);

-- One waiting request per address.
create unique index if not exists signup_requests_one_waiting on signup_requests(email) where status = 'PENDING';

-- Only the backend reads it; with row level security on and no policy, nothing else can.
alter table signup_requests enable row level security;
grant select, insert, update, delete on signup_requests to service_role;
