-- Administrators are not monitored and belong to no department, so the "Human Resources" placeholder department goes.
-- Staff and unit heads must still have a department. Run in the Supabase SQL editor before deploying the matching code.
begin;

alter table employees alter column department_id drop not null;

alter table employees add constraint employees_department_unless_admin
  check (role = 'ADMIN' or department_id is not null);

update employees set department_id = null where role = 'ADMIN';

delete from departments where code = 'HR';

-- Escalations raised about an administrator before this rule: nothing checks those people any more, so they would stay open.
update escalations set status = 'RESOLVED', resolved_at = now()
  where status <> 'RESOLVED' and employee_id in (select id from employees where role = 'ADMIN');

commit;
