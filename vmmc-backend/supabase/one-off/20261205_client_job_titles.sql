-- ONE-OFF DATA SCRIPT (not a migration): make every unit head's and staff member's job title match their TB DOTS section.
--
-- Why: the department restructure (20261205_client_departments.sql) moved people between sections but left their job titles
-- alone, so a Pulmonary Medicine unit head still read "Nursing Unit Supervisor" and a Pulmonary Medicine staff member
-- "Dietary Aide". The title is plain display text (the header pill, the profile card, the registry, the tracker); no permission
-- or rule reads it. The real titles come with the client's own records later.
--
-- What it sets:   UNIT_HEAD -> "<section name> Unit Head"      STAFF -> "<section name> Staff"
-- What it skips:  administrators. Their title is printed under the signature on the clearance certificate, so it is not
--                 changed without a decision on what it should say.
-- Old titles are not lost for good: the seed ones are in supabase/seed.sql and the six real accounts are in the README.
--
-- Run PART 1 first and look. Run PART 2 once. Then sign out and back in so the header pill picks the new title up.

-- =============================================================================================================
-- PART 1: PREVIEW (read-only)
-- =============================================================================================================
select d.name as section, e.employee_id, e.full_name, e.role,
       e.job_title as old_title,
       case e.role when 'UNIT_HEAD' then d.name || ' Unit Head' else d.name || ' Staff' end as new_title
from employees e
join departments d on d.id = e.department_id
where e.role in ('UNIT_HEAD', 'STAFF')
order by d.name, e.role desc, e.employee_id;

-- =============================================================================================================
-- PART 2: APPLY (expect "UPDATE 23": 6 unit heads + 17 staff)
-- =============================================================================================================
update employees e
set job_title = case e.role when 'UNIT_HEAD' then d.name || ' Unit Head' else d.name || ' Staff' end,
    updated_at = now()
from departments d
where d.id = e.department_id
  and e.role in ('UNIT_HEAD', 'STAFF');

-- =============================================================================================================
-- PART 3: CHECK (read-only). Every title should now start with its own section's name.
-- =============================================================================================================
select d.name as section, e.role, count(*) as people, min(e.job_title) as title_example
from employees e
join departments d on d.id = e.department_id
where e.role in ('UNIT_HEAD', 'STAFF')
group by d.name, e.role
order by d.name, e.role desc;
