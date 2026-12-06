-- ONE-OFF DATA SCRIPT (not a migration): put the TB DOTS sections in place of the seed departments.
--
-- Why it is not in supabase/migrations/: it names specific accounts of THIS database. A fresh database built from the
-- migrations and seed.sql does not have them, and the preflight below would (rightly) refuse to run. Run it by hand, once,
-- in the Supabase SQL editor, in the order below. Nothing runs until you run PART 2.
--
-- Context (5 December 2026): the client's sections are Oncology, Heart Institute, Neurology, Gastroenterology, Nephrology and
-- Pulmonary Medicine. TB DOTS is the whole program, not a department, and HR holds the admin role. This is for the defence,
-- not the client's real records, so the staff spread is arbitrary and the codes are placeholders.
--
-- What it does:
--   * creates the six sections plus "Human Resources" (employees.department_id is required, so admins need some department;
--     they are left out of every screening list and count, so it never shows in a chart);
--   * gives each section a unit head: your two REAL unit-head accounts first, then the three seed unit heads, and promotes the
--     seed account VMMC-23-0002 (a staff member now, the old OPD supervisor) back to unit head so all six sections have one;
--   * puts the two REAL staff accounts in the same section as a real unit head, so the unit-head view can be tested with
--     accounts you can sign in to;
--   * spreads every other staff member evenly across the six sections, in employee-ID order;
--   * moves the three admins to Human Resources;
--   * re-points open and acknowledged escalations to the new unit head of the person's section (they pointed at old heads);
--   * deletes the five old departments (OPD, RAD, DIET, ADM, TBDOTS) once nobody is left in them.
-- It deletes NO accounts, and stops without changing anything if the accounts are not what it expects.

-- =============================================================================================================
-- PART 1: PREVIEW (read-only). Run this first and look at who goes where.
-- =============================================================================================================
with dept(code, ord) as (values ('ONC', 1), ('HRT', 2), ('NEU', 3), ('GAS', 4), ('NEP', 5), ('PUL', 6)),
fixed(employee_id, dept_code) as (values
  ('VMMC-25-0025', 'PUL'), ('VMMC-25-0024', 'PUL'),   -- real unit head + real staff
  ('VMMC-25-0023', 'NEP'), ('VMMC-25-0021', 'NEP'),   -- real unit head + real staff
  ('VMMC-23-0004', 'ONC'), ('VMMC-23-0003', 'HRT'), ('VMMC-23-0005', 'NEU'),
  ('VMMC-23-0002', 'GAS')                             -- promoted back to unit head
),
rest as (
  select e.employee_id, row_number() over (order by e.employee_id) as n
  from employees e
  where e.role = 'STAFF' and e.employee_id not in (select employee_id from fixed)
),
p as (
  select employee_id, dept_code from fixed
  union all select e.employee_id, 'HR' from employees e where e.role = 'ADMIN'
  union all select r.employee_id, d.code from rest r join dept d on d.ord = ((r.n - 1) % 6) + 1
)
select p.dept_code as new_dept, e.employee_id, e.full_name, e.role,
       d.code as old_dept, (e.email not like '%@vmmc.gov.ph') as real_email
from p
join employees e on e.employee_id = p.employee_id
left join departments d on d.id = e.department_id
order by p.dept_code, e.role, e.employee_id;

-- =============================================================================================================
-- PART 2: APPLY. Run only after the preview looks right. One transaction: any problem undoes everything.
-- =============================================================================================================
do $$
declare
  problems text;
  head_count int;
  old_left int;
begin
  -- 1. Preflight: the accounts must be what this script expects, and there must be no other unit head or admin.
  select string_agg(format('%s (wanted %s, %s)', x.employee_id, x.role, x.kind), '; ')
  into problems
  from (values
    ('VMMC-23-0003', 'UNIT_HEAD', 'fake'), ('VMMC-23-0004', 'UNIT_HEAD', 'fake'), ('VMMC-23-0005', 'UNIT_HEAD', 'fake'),
    ('VMMC-25-0023', 'UNIT_HEAD', 'real'), ('VMMC-25-0025', 'UNIT_HEAD', 'real'),
    ('VMMC-23-0002', 'STAFF', 'fake'), ('VMMC-25-0021', 'STAFF', 'real'), ('VMMC-25-0024', 'STAFF', 'real'),
    ('VMMC-23-0001', 'ADMIN', 'fake'), ('VMMC-25-0022', 'ADMIN', 'real'), ('VMMC-25-0026', 'ADMIN', 'real')
  ) as x(employee_id, role, kind)
  left join employees e on e.employee_id = x.employee_id
  where e.id is null
     or e.role::text <> x.role
     or (e.email not like '%@vmmc.gov.ph') <> (x.kind = 'real');
  if problems is not null then
    raise exception 'Preflight failed, nothing was changed. These accounts are not as expected: %', problems;
  end if;

  select count(*) into head_count from employees where role = 'UNIT_HEAD';
  if head_count <> 5 then
    raise exception 'Preflight failed, nothing was changed: expected exactly 5 unit heads before the promotion, found %.', head_count;
  end if;
  if (select count(*) from employees where role = 'ADMIN') <> 3 then
    raise exception 'Preflight failed, nothing was changed: expected exactly 3 administrators.';
  end if;

  -- 2. The new departments.
  insert into departments (name, code) values
    ('Oncology', 'ONC'), ('Heart Institute', 'HRT'), ('Neurology', 'NEU'),
    ('Gastroenterology', 'GAS'), ('Nephrology', 'NEP'), ('Pulmonary Medicine', 'PUL'),
    ('Human Resources', 'HR')
  on conflict (code) do nothing;

  -- 3. Who goes where (the same plan as the preview, computed before anyone's role changes).
  create temporary table plan on commit drop as
  with dept(code, ord) as (values ('ONC', 1), ('HRT', 2), ('NEU', 3), ('GAS', 4), ('NEP', 5), ('PUL', 6)),
  fixed(employee_id, dept_code) as (values
    ('VMMC-25-0025', 'PUL'), ('VMMC-25-0024', 'PUL'),
    ('VMMC-25-0023', 'NEP'), ('VMMC-25-0021', 'NEP'),
    ('VMMC-23-0004', 'ONC'), ('VMMC-23-0003', 'HRT'), ('VMMC-23-0005', 'NEU'),
    ('VMMC-23-0002', 'GAS')
  ),
  rest as (
    select e.employee_id, row_number() over (order by e.employee_id) as n
    from employees e
    where e.role = 'STAFF' and e.employee_id not in (select employee_id from fixed)
  )
  select employee_id, dept_code from fixed
  union all select e.employee_id, 'HR' from employees e where e.role = 'ADMIN'
  union all select r.employee_id, d.code from rest r join dept d on d.ord = ((r.n - 1) % 6) + 1;

  -- 4. Promote the sixth unit head, and give the seed unit heads titles that match their new sections.
  update employees set role = 'UNIT_HEAD', updated_at = now() where employee_id = 'VMMC-23-0002' and role = 'STAFF';
  update employees e set job_title = t.title, updated_at = now()
  from (values
    ('VMMC-23-0004', 'Oncology Unit Head'), ('VMMC-23-0003', 'Heart Institute Unit Head'),
    ('VMMC-23-0005', 'Neurology Unit Head'), ('VMMC-23-0002', 'Gastroenterology Unit Head')
  ) as t(employee_id, title)
  where e.employee_id = t.employee_id;

  -- 5. Move everyone.
  update employees e set department_id = d.id, updated_at = now()
  from plan p join departments d on d.code = p.dept_code
  where e.employee_id = p.employee_id;

  -- 6. Set each section's unit head, and clear the old departments' heads.
  update departments d set unit_head_id = e.id
  from (values
    ('PUL', 'VMMC-25-0025'), ('NEP', 'VMMC-25-0023'), ('ONC', 'VMMC-23-0004'),
    ('HRT', 'VMMC-23-0003'), ('NEU', 'VMMC-23-0005'), ('GAS', 'VMMC-23-0002')
  ) as h(code, employee_id)
  join employees e on e.employee_id = h.employee_id
  where d.code = h.code;
  update departments set unit_head_id = null where code in ('OPD', 'RAD', 'DIET', 'ADM', 'TBDOTS');

  -- 7. Open and acknowledged escalations go to the new unit head of the person's section (resolved ones stay as history).
  update escalations x set escalated_to_id = d.unit_head_id
  from employees e join departments d on d.id = e.department_id
  where x.employee_id = e.id
    and x.status in ('OPEN', 'ACKNOWLEDGED')
    and d.unit_head_id is not null
    and x.escalated_to_id <> d.unit_head_id;

  -- 8. Retire the old departments, but only if nobody is left in them.
  select count(*) into old_left
  from employees e join departments d on d.id = e.department_id
  where d.code in ('OPD', 'RAD', 'DIET', 'ADM', 'TBDOTS');
  if old_left > 0 then
    raise exception 'Nothing was changed: % people are still in an old department.', old_left;
  end if;
  delete from departments where code in ('OPD', 'RAD', 'DIET', 'ADM', 'TBDOTS');

  -- 9. Every one of the six sections must now have a unit head.
  if exists (select 1 from departments where code in ('ONC', 'HRT', 'NEU', 'GAS', 'NEP', 'PUL') and unit_head_id is null) then
    raise exception 'Nothing was changed: a section has no unit head.';
  end if;

  raise notice 'Done: % people placed, 6 sections with a unit head, 5 old departments removed.', (select count(*) from plan);
end $$;

-- =============================================================================================================
-- PART 3: CHECK (read-only). Run after PART 2.
-- =============================================================================================================
select d.code, d.name,
       h.employee_id as unit_head, h.full_name as head_name,
       (select count(*) from employees e where e.department_id = d.id and e.role = 'STAFF') as staff,
       (select count(*) from employees e where e.department_id = d.id and e.role = 'ADMIN') as admins
from departments d left join employees h on h.id = d.unit_head_id
order by d.code;
