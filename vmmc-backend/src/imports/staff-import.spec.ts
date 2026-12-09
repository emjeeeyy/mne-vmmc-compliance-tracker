import { rowsOf } from './import-test-helpers';
import { analyseStaff, Department, ExistingPerson, STAFF_COLUMNS } from './staff-import';

const TODAY = '2026-12-09';
const PUL: Department = { id: 'd-pul', name: 'Pulmonary Medicine', code: 'PUL' };
const NEP: Department = { id: 'd-nep', name: 'Nephrology', code: 'NEP' };

const person = (over: Partial<ExistingPerson> & Pick<ExistingPerson, 'id' | 'employee_id' | 'email'>): ExistingPerson => ({
  full_name: 'Ana Reyes',
  department_id: PUL.id,
  birth_date: '1990-05-10',
  date_hired: '2020-01-06',
  phone: '09171234567',
  job_title: 'Pulmonary Medicine Staff',
  role: 'STAFF',
  employment_status: 'ACTIVE',
  auth_user_id: null,
  ...over,
});
const ANA = person({ id: 'p-ana', employee_id: 'VMMC-26-0001', email: 'ana@example.test' });
const BEN = person({ id: 'p-ben', employee_id: 'VMMC-26-0002', email: 'ben@example.test', full_name: 'Ben Cruz', auth_user_id: 'auth-ben' });
const HEAD = person({ id: 'p-head', employee_id: 'VMMC-26-0003', email: 'head@example.test', full_name: 'Hilda Head', role: 'UNIT_HEAD' });
const GONE = person({ id: 'p-gone', employee_id: 'VMMC-26-0004', email: 'gina@example.test', full_name: 'Gina Lopez', employment_status: 'INACTIVE' });

const ADMIN = person({ id: 'p-admin', employee_id: 'VMMC-26-0005', email: 'hana@example.test', full_name: 'Hana Santos', role: 'ADMIN', department_id: null });

const HEADER = 'employee_id,full_name,email,department,birth_date,date_hired,mobile_number,job_title';
const NEW = 'VMMC-26-0100,Carla Diaz,Carla.Diaz@Example.TEST,PUL,1991-12-20,2024-06-01,0917 555 0100,';

function analyse(lines: string[], options: { people?: ExistingPerson[]; paused?: boolean } = {}) {
  return analyseStaff(rowsOf(STAFF_COLUMNS, HEADER, ...lines), {
    today: TODAY,
    people: options.people ?? [ANA, BEN, HEAD, GONE],
    departments: [PUL, NEP],
    windowDaysBefore: 14,
    remindersPaused: options.paused ?? false,
  });
}
const messages = (problems: { message: string }[]) => problems.map((p) => p.message).join(' | ');

describe('staff list: adding people', () => {
  it('adds a new person, with the email in lower case and a job title made from the department', () => {
    const out = analyse([NEW]);

    expect(out.errors).toEqual([]);
    expect(out.inserts).toEqual([
      {
        employee_id: 'VMMC-26-0100',
        full_name: 'Carla Diaz',
        email: 'carla.diaz@example.test',
        department_id: 'd-pul',
        birth_date: '1991-12-20',
        date_hired: '2024-06-01',
        phone: '09175550100',
        job_title: 'Pulmonary Medicine Staff',
      },
    ]);
    expect(out.updates).toEqual([]);
    expect(out.preview[0].person).toBe('Carla Diaz (VMMC-26-0100)');
  });

  it('never says what role or account a person has: the file cannot give anyone access', () => {
    const [row] = analyse([NEW]).inserts;

    expect(Object.keys(row)).not.toContain('role');
    expect(Object.keys(row)).not.toContain('auth_user_id');
    expect(Object.keys(row)).not.toContain('employment_status');
  });

  it.each([
    ['the department name in any case', 'nephrology'],
    ['its short code', 'nep'],
  ])('finds the department by %s', (_case, written) => {
    const out = analyse([`VMMC-26-0100,Carla Diaz,c@example.test,${written},1991-03-20,,,`]);

    expect(out.inserts[0].department_id).toBe('d-nep');
    expect(out.inserts[0].job_title).toBe('Nephrology Staff');
  });

  it.each([
    ['09175550100', '09175550100'],
    ['+63 917 555 0100', '09175550100'],
    ['639175550100', '09175550100'],
    ['9175550100', '09175550100'], // Excel drops the first zero
    ['0917-555-0100', '09175550100'],
  ])('reads the mobile number %s', (written, stored) => {
    expect(analyse([`VMMC-26-0100,Carla Diaz,c@example.test,PUL,1991-03-20,,${written},`]).inserts[0].phone).toBe(stored);
  });

  it('takes a contract-of-service ID, and a job title as written', () => {
    const [row] = analyse(['vmmc-cos-26-0100,Carla Diaz,c@example.test,PUL,1991-03-20,,,Staff Nurse']).inserts;

    expect(row).toMatchObject({ employee_id: 'VMMC-COS-26-0100', job_title: 'Staff Nurse', phone: null, date_hired: null });
  });
});

describe('staff list: mistakes stop the file, and say what to do', () => {
  it.each([
    ['VMMC-00-0000,Juan Dela Cruz,juan.delacruz@example.com,PUL,1990-03-15,,,', 'example row'],
    ['12345,Carla Diaz,c@example.test,PUL,1991-03-20,,,', 'VMMC-25-0021'],
    ['VMMC-26-0100,,c@example.test,PUL,1991-03-20,,,', 'full_name is empty'],
    ['VMMC-26-0100,Carla Diaz,not-an-email,PUL,1991-03-20,,,', 'not an email address'],
    ['VMMC-26-0100,Carla Diaz,c@example.test,Radiology,1991-03-20,,,', 'Pulmonary Medicine, Nephrology'],
    ['VMMC-26-0100,Carla Diaz,c@example.test,PUL,3/20/1991,,,', 'year-month-day'],
    ['VMMC-26-0100,Carla Diaz,c@example.test,PUL,2020-03-20,,,', 'Check the year'],
    ['VMMC-26-0100,Carla Diaz,c@example.test,PUL,1991-03-20,1990-01-01,,', 'before the birth_date'],
    ['VMMC-26-0100,Carla Diaz,c@example.test,PUL,1991-03-20,,12345,', 'mobile number'],
  ])('%s', (line, words) => {
    const out = analyse([line]);

    expect(messages(out.errors)).toContain(words);
    expect(out.inserts).toEqual([]);
  });

  it('counts a repeated row once', () => {
    const out = analyse([NEW, NEW]);

    expect(out.inserts).toHaveLength(1);
    expect(out.repeatedInFile).toBe(1);
    expect(out.errors).toEqual([]);
  });

  it('refuses one ID with two sets of details', () => {
    const out = analyse([NEW, NEW.replace('1991-12-20', '1991-12-21')]);

    expect(messages(out.errors)).toContain('Line 2 already has VMMC-26-0100');
  });

  it('refuses two people sharing an email in the file', () => {
    const out = analyse([NEW, 'VMMC-26-0101,Dan Uy,carla.diaz@example.test,PUL,1992-01-01,,,']);

    expect(messages(out.errors)).toContain('Line 2 uses the same email');
  });

  it('refuses an email that already belongs to someone else', () => {
    const out = analyse(['VMMC-26-0100,Carla Diaz,BEN@example.test,PUL,1991-03-20,,,']);

    expect(messages(out.errors)).toContain('already belongs to Ben Cruz (VMMC-26-0002)');
    expect(out.inserts).toEqual([]);
  });
});

describe('staff list: people already in the system', () => {
  const ANA_ROW = 'VMMC-26-0001,Ana Reyes,ana@example.test,PUL,1990-05-10,2020-01-06,09171234567,Pulmonary Medicine Staff';

  it('leaves a row that matches alone', () => {
    const out = analyse([ANA_ROW]);

    expect(out).toMatchObject({ alreadyOnFile: 1, inserts: [], updates: [], errors: [] });
  });

  it('does not rub out what is there because a cell was left empty', () => {
    const out = analyse(['VMMC-26-0001,Ana Reyes,ana@example.test,PUL,1990-05-10,,,']);

    expect(out).toMatchObject({ alreadyOnFile: 1, updates: [] });
  });

  it('corrects someone who has not signed up, and shows the old and new values', () => {
    const out = analyse(['VMMC-26-0001,Ana Reyes,ana.reyes@example.test,PUL,1990-06-11,,,']);

    expect(out.updates).toEqual([
      {
        employee_id: 'VMMC-26-0001',
        full_name: 'Ana Reyes',
        email: 'ana.reyes@example.test',
        department_id: 'd-pul',
        birth_date: '1990-06-11',
        date_hired: '2020-01-06',
        phone: '09171234567',
        job_title: 'Pulmonary Medicine Staff',
      },
    ]);
    expect(out.corrections).toEqual([
      { line: 2, person: 'Ana Reyes (VMMC-26-0001)', summary: 'email: ana@example.test → ana.reyes@example.test; birth date: 1990-05-10 → 1990-06-11' },
    ]);
    expect(out.redoExamsFor).toEqual(['p-ana']);
    expect(out.inserts).toEqual([]);
  });

  it('redoes no exam record for a change that does not move one', () => {
    expect(analyse(['VMMC-26-0001,Ana M. Reyes,ana@example.test,PUL,1990-05-10,,,']).redoExamsFor).toEqual([]);
  });

  it('moves a job title that was made from the department along with the person', () => {
    const [row] = analyse(['VMMC-26-0001,Ana Reyes,ana@example.test,NEP,1990-05-10,,,']).updates;

    expect(row).toMatchObject({ department_id: 'd-nep', job_title: 'Nephrology Staff' });
  });

  it('keeps a job title that was typed by hand when the department changes', () => {
    const nurse = { ...ANA, job_title: 'Head Nurse' };

    const [row] = analyse(['VMMC-26-0001,Ana Reyes,ana@example.test,NEP,1990-05-10,,,'], { people: [nurse] }).updates;

    expect(row.job_title).toBe('Head Nurse');
  });

  it.each([
    ['VMMC-26-0002,Ben Cruz,new.ben@example.test,PUL,1990-05-10,,,', 'has already signed up'],
    ['VMMC-26-0003,Hilda Head,new.head@example.test,PUL,1990-05-10,,,', 'is a unit head'],
    ['VMMC-26-0004,Gina Lopez,new.gina@example.test,PUL,1990-05-10,,,', 'is not an active employee'],
  ])('never changes %s', (line, why) => {
    const out = analyse([line]);

    expect(out.updates).toEqual([]);
    expect(out.inserts).toEqual([]);
    expect(out.errors).toEqual([]);
    expect(messages(out.warnings)).toContain(why);
    expect(messages(out.warnings)).toContain('email');
  });
});

describe('staff list: an administrator’s row', () => {
  it.each([
    ['a department that does not exist', 'VMMC-26-0005,Hana Santos,hana@example.test,Human Resources,1982-07-07,,,'],
    ['no department at all', 'VMMC-26-0005,Hana Santos,hana@example.test,,1982-07-07,,,'],
    ['other details of theirs changed', 'VMMC-26-0005,Hana S.,other@example.test,PUL,1982-07-07,,,'],
  ])('is left alone with %s, and does not stop the rest of the file', (_case, line) => {
    const out = analyse([line, NEW], { people: [ADMIN] });

    expect(out.errors).toEqual([]);
    expect(out.warnings).toContainEqual({
      line: 2,
      column: null,
      message: 'Hana Santos (VMMC-26-0005) is an administrator, so the file leaves them as they are.',
    });
    expect(out.updates).toEqual([]);
    expect(out.inserts.map((row) => row.employee_id)).toEqual(['VMMC-26-0100']);
  });

  it('still refuses another person who is given the administrator’s email', () => {
    const out = analyse(['VMMC-26-0100,Carla Diaz,hana@example.test,PUL,1991-12-20,,,'], { people: [ADMIN] });

    expect(messages(out.errors)).toContain('already belongs to Hana Santos');
    expect(out.inserts).toEqual([]);
  });
});

describe('staff list: what the import will set off', () => {
  it('says how many are already past this year’s deadline or due now', () => {
    const out = analyse([
      'VMMC-26-0100,Past Deadline,a@example.test,PUL,1991-03-20,,,',
      'VMMC-26-0101,Due Now,b@example.test,PUL,1991-12-20,,,',
      'VMMC-26-0102,New Hire,c@example.test,PUL,1991-03-20,2026-11-02,,',
    ]);

    expect(out.notes.join(' ')).toContain('1 person is already past this year’s exam deadline and 1 is due now');
    expect(out.notes.join(' ')).toContain('8 a.m.');
    expect(out.notes.join(' ')).toContain('creates their own account');
  });

  it('says reminders are off when they are, instead of warning of emails', () => {
    const out = analyse(['VMMC-26-0100,Past Deadline,a@example.test,PUL,1991-03-20,,,'], { paused: true });

    expect(out.notes.join(' ')).toContain('Reminders are switched off');
    expect(out.notes.join(' ')).not.toContain('8 a.m.');
  });

  it('points out rows with no date hired', () => {
    const out = analyse(['VMMC-26-0100,Past Deadline,a@example.test,PUL,1991-03-20,,,']);

    expect(messages(out.warnings)).toContain('1 new person has no date hired');
  });
});
