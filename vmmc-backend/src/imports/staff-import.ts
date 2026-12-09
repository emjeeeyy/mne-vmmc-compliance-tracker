import { isEmail } from 'class-validator';
import { normalizeEmployeeId } from '../common/assert-access';
import { isActiveEmployee } from '../common/employment-status';
import { SCREENING_EXEMPT_ROLE } from '../common/screened';
import { computeCycleDates } from '../compliance/sla-evaluator';
import { Analysis, emptyAnalysis, plural } from './analysis';
import { RowChecker } from './import-fields';
import { ColumnSpec, TableRow } from './import-table';
import { PREVIEW_ROWS } from './types';

/** The ID in the template's example row. It has the right shape, so it has to be refused by name. */
const EXAMPLE_ID = 'VMMC-00-0000';
/** Sign-up replaces an ID of any other shape with a new one (auth.service), so no other shape is let in. */
const ID_SHAPE = /^VMMC-(COS-)?\d{2}-\d{4}$/;

export const STAFF_COLUMNS: ColumnSpec[] = [
  { name: 'employee_id', required: true, help: 'Their hospital ID, like VMMC-25-0021, or VMMC-COS-25-0021 for contract of service.', example: EXAMPLE_ID },
  { name: 'full_name', required: true, help: 'Their full name.', example: 'Juan Dela Cruz' },
  { name: 'email', required: true, help: 'Their own email address. They create their account with it, and sign-in codes are sent to it.', example: 'juan.delacruz@example.com' },
  { name: 'department', required: true, help: 'The department’s name or short code.', example: 'Pulmonary Medicine' },
  { name: 'birth_date', required: true, help: 'Year-month-day. Their exam month comes from it. In Excel, give the date columns the custom format yyyy-mm-dd.', example: '1990-03-15' },
  { name: 'date_hired', required: false, help: 'Year-month-day. Left empty, they are treated as already working here, so this year’s exam is expected.', example: '2024-06-01' },
  { name: 'mobile_number', required: false, help: 'For text reminders, like 09171234567.', example: '09171234567' },
  { name: 'job_title', required: false, help: 'Left empty, it becomes the department name followed by "Staff".', example: '' },
];

export interface Department {
  id: string;
  name: string;
  code: string;
}

/** Someone already in the system, with everything a staff list can say about them. */
export interface ExistingPerson {
  id: string;
  employee_id: string;
  full_name: string;
  email: string;
  /** null for an administrator, who belongs to no department. */
  department_id: string | null;
  birth_date: string;
  date_hired: string | null;
  phone: string | null;
  job_title: string | null;
  role: string;
  employment_status: string | null;
  auth_user_id: string | null;
}

export interface StaffInput {
  /** Today in Manila (YYYY-MM-DD). */
  today: string;
  people: ExistingPerson[];
  departments: Department[];
  /** How many days before the birthday the exam window opens (the SLA setting). */
  windowDaysBefore: number;
  remindersPaused: boolean;
}

/** A Philippine mobile number as 09XXXXXXXXX, or null. Excel drops the first zero, so a bare 9XXXXXXXXX counts. */
export function philippineMobile(written: string): string | null {
  const match = /^(?:\+?63|0)?(9\d{9})$/.exec(written.replace(/[\s\-().]/g, ''));
  return match ? `0${match[1]}` : null;
}

/** Why the file may not change this person, or null when it may: only a staff member who has never signed in. A file must
 * not be able to move an account to another email address, or hand a unit head's place to someone. (An administrator's
 * row is set aside before this is asked.) */
function protectedBecause(person: ExistingPerson): string | null {
  if (person.auth_user_id) return 'has already signed up';
  if (person.role !== 'STAFF') return 'is a unit head';
  if (!isActiveEmployee(person.employment_status)) return 'is not an active employee';
  return null;
}

export function analyseStaff(rows: TableRow[], input: StaffInput): Analysis {
  const out = emptyAnalysis();
  const ctx = { today: input.today, people: new Map<string, never>() };
  const byId = new Map(input.people.map((p) => [normalizeEmployeeId(p.employee_id), p]));
  const byEmail = new Map(input.people.map((p) => [p.email.toLowerCase(), p]));
  const departments = new Map<string, Department>();
  for (const d of input.departments) departments.set(d.name.toLowerCase(), d).set(d.code.toLowerCase(), d);
  const departmentName = new Map(input.departments.map((d) => [d.id, d.name]));
  const titleFor = (departmentId: string | null) => `${departmentName.get(departmentId ?? '') ?? ''} Staff`;
  const youngest = `${Number(input.today.slice(0, 4)) - 15}${input.today.slice(4)}`;

  const idsInFile = new Map<string, { line: number; values: string }>();
  const emailsInFile = new Map<string, number>();
  /** Whose exams this file creates or moves, for the note about who will be reminded. */
  const exams: { birth: string; hired: string | null }[] = [];
  let withoutHireDate = 0;

  for (const row of rows) {
    const check = new RowChecker(row, ctx, out.errors);
    const before = out.errors.length;

    const id = normalizeEmployeeId(check.get('employee_id'));
    if (!id) check.fail('employee_id', 'The employee_id is empty.');
    else if (id === EXAMPLE_ID) check.fail('employee_id', 'This is the example row from the template. Delete it, then check the file again.');
    else if (!ID_SHAPE.test(id)) check.fail('employee_id', `"${check.get('employee_id')}" is not an employee ID this system can use. It looks like VMMC-25-0021, or VMMC-COS-25-0021 for contract of service.`);

    const name = check.text('full_name', { required: true, max: 120 });
    const email = check.text('email', { required: true, max: 160 })?.toLowerCase();
    if (email && !isEmail(email)) check.fail('email', `"${check.get('email')}" is not an email address.`);

    // An administrator is not on the staff list: their row is left alone, so it may name a department or none.
    const admin = byId.get(id);
    if (admin?.role === SCREENING_EXEMPT_ROLE) {
      out.warnings.push({ line: row.line, column: null, message: `${admin.full_name} (${admin.employee_id}) is an administrator, so the file leaves them as they are.` });
      continue;
    }

    const departmentWritten = check.text('department', { required: true, max: 120 });
    const department = departmentWritten ? departments.get(departmentWritten.toLowerCase()) : undefined;
    if (departmentWritten && !department) {
      check.fail('department', `There is no department called "${departmentWritten}". Use one of: ${input.departments.map((d) => d.name).join(', ')}.`);
    }

    const birth = check.day('birth_date', { required: true });
    if (birth && birth > youngest) check.fail('birth_date', `"${birth}" would make them younger than 15. Check the year.`);
    const hired = check.day('date_hired', { required: false, notFuture: false, notBefore: birth ? { column: 'birth_date', value: birth } : undefined });

    const phoneWritten = check.get('mobile_number');
    const phone = phoneWritten ? philippineMobile(phoneWritten) : undefined;
    if (phone === null) check.fail('mobile_number', `"${phoneWritten}" is not a Philippine mobile number. Write it like 09171234567, or leave it empty.`);
    const title = check.text('job_title', { required: false, max: 120 });

    if (out.errors.length > before || !name || !email || !department || !birth) continue;

    const values = JSON.stringify([name, email, department.id, birth, hired ?? '', phone ?? '', title ?? '']);
    const earlier = idsInFile.get(id);
    if (earlier) {
      if (earlier.values === values) {
        out.repeatedInFile++;
        out.warnings.push({ line: row.line, column: null, message: `Repeats line ${earlier.line}; counted once.` });
      } else {
        check.fail(null, `Line ${earlier.line} already has ${id} with different details. Keep one of them.`);
      }
      continue;
    }
    idsInFile.set(id, { line: row.line, values });

    const sameEmail = emailsInFile.get(email);
    if (sameEmail !== undefined) {
      check.fail('email', `Line ${sameEmail} uses the same email. Each person needs their own.`);
      continue;
    }
    emailsInFile.set(email, row.line);

    const owner = byEmail.get(email);
    if (owner && normalizeEmployeeId(owner.employee_id) !== id) {
      check.fail('email', `This email already belongs to ${owner.full_name} (${owner.employee_id}). Each person needs their own.`);
      continue;
    }

    const existing = byId.get(id);
    if (!existing) {
      out.inserts.push({
        employee_id: id,
        full_name: name,
        email,
        department_id: department.id,
        birth_date: birth,
        date_hired: hired ?? null,
        phone: phone ?? null,
        job_title: title ?? titleFor(department.id),
      });
      if (out.preview.length < PREVIEW_ROWS) {
        out.preview.push({ line: row.line, person: `${name} (${id})`, summary: `${department.name}, born ${birth}${hired ? `, hired ${hired}` : ''}, ${email}` });
      }
      exams.push({ birth, hired: hired ?? null });
      if (!hired) withoutHireDate++;
      continue;
    }

    // An empty cell keeps what is there. A job title that was made from the old department moves with the person.
    const next = {
      employee_id: existing.employee_id,
      full_name: name,
      email,
      department_id: department.id,
      birth_date: birth,
      date_hired: hired ?? existing.date_hired,
      phone: phone ?? existing.phone,
      job_title: title ?? (existing.job_title === titleFor(existing.department_id) ? titleFor(department.id) : existing.job_title),
    };
    const why = protectedBecause(existing);
    const storedPhone = existing.phone ? (philippineMobile(existing.phone) ?? existing.phone) : '';
    const changes = [
      ['name', existing.full_name, next.full_name],
      ['email', why ? existing.email.toLowerCase() : existing.email, next.email],
      ['department', departmentName.get(existing.department_id ?? '') ?? '', department.name],
      ['birth date', existing.birth_date, next.birth_date],
      ['date hired', existing.date_hired ?? '', next.date_hired ?? ''],
      ['mobile number', storedPhone, phone ?? storedPhone],
      ['job title', existing.job_title ?? '', next.job_title ?? ''],
    ].filter(([, was, now]) => was !== now);

    if (changes.length === 0) {
      out.alreadyOnFile++;
    } else if (why) {
      out.warnings.push({
        line: row.line,
        column: null,
        message: `${existing.full_name} (${existing.employee_id}) ${why}, so the file does not change them. Different in the file: ${changes.map(([what]) => what).join(', ')}.`,
      });
    } else {
      out.updates.push(next);
      out.corrections.push({
        line: row.line,
        person: `${name} (${existing.employee_id})`,
        summary: changes.map(([what, was, now]) => `${what}: ${was || '(none)'} → ${now || '(none)'}`).join('; '),
      });
      if (next.birth_date !== existing.birth_date || next.date_hired !== existing.date_hired) {
        out.redoExamsFor.push(existing.id);
        exams.push({ birth: next.birth_date, hired: next.date_hired });
      }
    }
  }

  if (withoutHireDate > 0) {
    out.warnings.push({
      line: null,
      column: 'date_hired',
      message: `${plural(withoutHireDate, 'new person', 'new people')} ${withoutHireDate === 1 ? 'has' : 'have'} no date hired, so they are treated as already working here and this year’s exam is expected of them.`,
    });
  }
  const reminders = reminderNote(exams, input);
  if (reminders) out.notes.push(reminders);
  if (out.inserts.length > 0) {
    out.notes.push('This import sends nothing to anyone. Each new person creates their own account from the log-in page, using the email in this file.');
  }
  return out;
}

/** The daily check reminds anyone whose exam is due or past, so say how many that is before they are added. */
function reminderNote(exams: { birth: string; hired: string | null }[], input: StaffInput): string | null {
  let overdue = 0;
  let dueNow = 0;
  for (const { birth, hired } of exams) {
    const { windowOpenDate, dueDate } = computeCycleDates(new Date(birth), Number(input.today.slice(0, 4)), input.windowDaysBefore);
    if (hired && windowOpenDate < hired) continue; // joined after this year's window opened: not owed
    if (input.today > dueDate) overdue++;
    else if (input.today >= windowOpenDate) dueNow++;
  }
  if (overdue + dueNow === 0) return null;

  const are = (n: number) => (n === 1 ? 'is' : 'are');
  const parts: string[] = [];
  if (overdue > 0) parts.push(`${plural(overdue, 'person', 'people')} ${are(overdue)} already past this year’s exam deadline`);
  if (dueNow > 0) parts.push(`${overdue > 0 ? dueNow : plural(dueNow, 'person', 'people')} ${are(dueNow)} due now`);
  const after = input.remindersPaused
    ? 'Reminders are switched off at the moment, so nothing is sent until they are switched on again.'
    : 'The next daily check (8 a.m.) sends them reminders. If their exams are not in the system yet, have reminders switched off before you import.';
  return `${parts.join(' and ')}. ${after}`;
}
