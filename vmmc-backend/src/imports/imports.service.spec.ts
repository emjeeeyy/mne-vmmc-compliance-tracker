import { BadRequestException, ConflictException, InternalServerErrorException } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { ConfigService } from '@nestjs/config';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { ImportsService } from './imports.service';
import { MAX_IMPORT_BYTES } from './types';

const ADMIN = { id: 'emp-admin', employeeId: 'VMMC-26-0004', role: 'ADMIN' } as EmployeeContext;

const file = (text: string | Buffer): Express.Multer.File => {
  const buffer = Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8');
  return { buffer, size: buffer.length, originalname: 'import.csv' } as Express.Multer.File;
};

const FLU = 'employee_id,vaccine,dose,date_given,next_due,quarter\nVMMC-26-0001,Influenza,1,2026-03-15,2027-03-15,Q1\nVMMC-26-0002,Influenza,1,2026-03-16,2027-03-16,Q1\n';

/** The service with the real exam-record service behind it, over one database. */
function serviceOver(client: unknown, settings: Record<string, string> = {}) {
  const supabase = { getClient: () => client } as unknown as SupabaseService;
  const records = new ComplianceRecordService(supabase);
  const config = { get: (key: string) => settings[key] } as unknown as ConfigService;
  return { records, service: new ImportsService(supabase, records, config) };
}

function build(wrap?: (db: InMemoryDatabase) => unknown) {
  const db = new InMemoryDatabase();
  const person = (id: string, employeeId: string, name: string, role = 'STAFF', status = 'ACTIVE') =>
    db.seed('employees', { id, employee_id: employeeId, full_name: name, email: `${id}@example.com`, role, birth_date: '1985-01-01', employment_status: status });
  person('emp-ana', 'VMMC-26-0001', 'Ana Reyes');
  person('emp-ben', 'VMMC-26-0002', 'Ben Cruz');
  person('emp-gone', 'VMMC-26-0003', 'Gina Lopez', 'STAFF', 'INACTIVE');
  person('emp-admin', 'VMMC-26-0004', 'Hana Santos', 'ADMIN');
  db.seed('departments', { id: 'dep-pul', name: 'Pulmonary Medicine', code: 'PUL' });
  const { service } = serviceOver(wrap ? wrap(db) : db.client);
  return { db, service };
}

describe('ImportsService.check: a check saves nothing', () => {
  it('reads the file and reports what would be saved, and the tables are untouched', async () => {
    const { db, service } = build();
    const report = await service.check('IMMUNIZATION', file(FLU));
    expect(report).toMatchObject({ kind: 'IMMUNIZATION', rowsRead: 2, willAdd: 2, alreadyOnFile: 0, errors: [], canImport: true });
    expect(report.preview).toHaveLength(2);
    expect(db.all('immunizations')).toEqual([]);
    expect(db.all('events')).toEqual([]);
  });

  it('reports every problem with its line, and cannot be imported', async () => {
    const { service } = build();
    const report = await service.check('IMMUNIZATION', file('employee_id,vaccine,dose,date_given\nVMMC-99-9999,Influenza,1,2026-03-15\nVMMC-26-0001,Influenza,0,3/15/2026\n'));
    expect(report.canImport).toBe(false);
    expect(report.errors.map((e) => [e.line, e.column])).toEqual([[2, 'employee_id'], [3, 'dose'], [3, 'date_given']]);
    expect(report.willAdd).toBe(1 - 1); // neither row is good
  });

  it('is not importable when every row is already on file, and says why', async () => {
    const { db, service } = build();
    await service.commit(ADMIN, 'IMMUNIZATION', file(FLU));
    expect(db.all('immunizations')).toHaveLength(2);
    const again = await service.check('IMMUNIZATION', file(FLU));
    expect(again).toMatchObject({ willAdd: 0, alreadyOnFile: 2, errors: [], canImport: false });
    expect(again.notes[0]).toContain('nothing new to import');
  });

  it('puts the errors in line order and caps a huge list, saying how many more there are', async () => {
    const { service } = build();
    const rows = Array.from({ length: 250 }, () => 'VMMC-99-9999,Influenza,1,2026-03-15').join('\n');
    const report = await service.check('IMMUNIZATION', file(`employee_id,vaccine,dose,date_given\n${rows}\n`));
    expect(report.errors).toHaveLength(200);
    expect(report.moreErrors).toBe(50);
    expect(report.errors.map((e) => e.line)).toEqual([...report.errors.map((e) => e.line)].sort((a, b) => (a ?? 0) - (b ?? 0)));
  });

  it('lists problems from the file itself and from the rows in line order, even when the file-level one is on a later line', async () => {
    const { service } = build();
    const report = await service.check('IMMUNIZATION', file('employee_id,vaccine,dose,date_given\nVMMC-99-9999,Influenza,1,2026-03-15\nVMMC-26-0001,Influenza,1,2026-03-15\nVMMC-26-0002,Influenza,1,2026-03-15,extra\n'));
    expect(report.errors.map((e) => e.line)).toEqual([2, 4]);
  });

  it('caps a long list of warnings the same way, and counts the rest', async () => {
    const { service } = build();
    const rows = Array.from({ length: 206 }, () => 'VMMC-26-0001,Influenza,1,2026-03-15').join('\n');
    const report = await service.check('IMMUNIZATION', file(`employee_id,vaccine,dose,date_given\n${rows}\n`));
    expect(report).toMatchObject({ willAdd: 1, repeatedInFile: 205, errors: [], canImport: true });
    expect(report.warnings).toHaveLength(200);
    expect(report.moreWarnings).toBe(5);
  });

  it('cannot be imported while any row has a problem, however many other rows are fine', async () => {
    const { service } = build();
    const report = await service.check('IMMUNIZATION', file('employee_id,vaccine,dose,date_given\nVMMC-26-0001,Influenza,1,2026-03-15\nVMMC-99-9999,Influenza,1,2026-03-15\n'));
    expect(report).toMatchObject({ willAdd: 1, canImport: false });
    expect(report.errors).toHaveLength(1);
  });

  it('finds a person whose ID is stored in another case, from an ID written the usual way', async () => {
    const { db, service } = build();
    db.seed('employees', { id: 'emp-low', employee_id: 'vmmc-26-0010', full_name: 'Lia Tan', role: 'STAFF', birth_date: '1985-01-01', employment_status: 'ACTIVE' });
    const report = await service.check('IMMUNIZATION', file('employee_id,vaccine,dose,date_given\nVMMC-26-0010,Influenza,1,2026-03-15\n'));
    expect(report).toMatchObject({ willAdd: 1, errors: [] });
  });

  it('reads a person\'s existing records however many there are, not only the first page the database returns', async () => {
    const { db, service } = build();
    for (let i = 0; i < 1005; i++) db.seed('immunizations', { employee_id: 'emp-ben', vaccine_type: 'Filler', dose: (i % 20) + 1, administered_date: '2020-01-01' });
    // 'zzz-last' sorts after every generated id, so this row is certainly on the second page (the rows are read in id order)
    db.seed('immunizations', { id: 'zzz-last', employee_id: 'emp-ana', vaccine_type: 'Influenza', dose: 1, administered_date: '2026-03-15', next_due_date: '2027-03-15' });
    const report = await service.check('IMMUNIZATION', file('employee_id,vaccine,dose,date_given\nVMMC-26-0001,Influenza,1,2026-03-15\n'));
    expect(report).toMatchObject({ alreadyOnFile: 1, willAdd: 0, errors: [] });
  });
});

describe('ImportsService.check: a file that cannot be read', () => {
  const problem = async (data: string | Buffer | undefined, kind: 'IMMUNIZATION' | 'PEP' | 'PRE_EMPLOYMENT' = 'IMMUNIZATION') => {
    const { service } = build();
    const report = await service.check(kind, data === undefined ? undefined : file(data));
    expect(report).toMatchObject({ canImport: false, willAdd: 0, rowsRead: 0 });
    expect(report.errors).toHaveLength(1);
    return report.errors[0].message;
  };

  it('asks for a file when none was sent', async () => {
    expect(await problem(undefined)).toBe('Choose a CSV file to check.');
  });

  it('recognises an Excel workbook saved instead of a CSV and says how to save it', async () => {
    expect(await problem(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]))).toContain('Excel workbook');
  });

  it('recognises a file that is not text', async () => {
    expect(await problem(Buffer.from([0x41, 0x00, 0x42, 0x00]))).toContain('does not look like a text file');
  });

  it('recognises a file saved in the old Windows encoding (a lone 0xE9 is not valid UTF-8) instead of showing garbled characters', async () => {
    expect(await problem(Buffer.concat([Buffer.from('employee_id,vaccine,dose,date_given\nVMMC-26-0001,Caf'), Buffer.from([0xe9]), Buffer.from(',1,2026-03-15\n')]))).toContain('not saved as UTF-8');
  });

  it('refuses a file over the size limit', async () => {
    expect(await problem(Buffer.alloc(MAX_IMPORT_BYTES + 1, 'a'))).toContain('larger than 1 MB');
  });

  it('accepts a file of exactly the size limit as far as its size goes (it is then read like any other)', async () => {
    expect(await problem(Buffer.alloc(MAX_IMPORT_BYTES, 'a'))).not.toContain('larger than');
  });

  it('refuses an empty file and a file with a header and no records', async () => {
    expect(await problem('')).toContain('The file is empty');
    expect(await problem('employee_id,vaccine,dose,date_given\n')).toContain('no records below it');
  });

  it('refuses a file for another kind of import by its columns', async () => {
    const message = await problem(FLU, 'PEP');
    expect(message).toContain('does not match the "Exposure (PEP) logs" import');
    expect(message).toContain('It should name: employee_id, exposure_date');
    expect(message).toContain("This file's first row names: employee_id, vaccine, dose");
  });

  it('refuses a quote that never closes', async () => {
    expect(await problem('employee_id,vaccine,dose,date_given\nVMMC-26-0001,"Influenza,1,2026-03-15\n')).toContain('never closes');
  });

  it('says so, in plain words, when the registry cannot be read', async () => {
    const { service } = build((db) => ({ from: (table: string) => (table === 'employees' ? { select: () => ({ order: () => ({ range: () => ({ returns: () => Promise.resolve({ data: null, error: { message: 'down' } }) }) }) }) } : db.client.from(table)) }));
    await expect(service.check('IMMUNIZATION', file(FLU))).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});

describe('ImportsService.commit', () => {
  it('refuses a request with no file, in words that say so', async () => {
    const { service } = build();
    await expect(service.commit(ADMIN, 'PEP', undefined)).rejects.toThrow('Choose a CSV file to import.');
  });

  it('saves every row of a clean file for the right people, and answers with the counts', async () => {
    const { db, service } = build();
    const result = await service.commit(ADMIN, 'IMMUNIZATION', file(FLU));
    expect(result).toEqual({ kind: 'IMMUNIZATION', label: 'Quarterly immunizations', added: 2, updated: 0, alreadyOnFile: 0, examsToCheck: 0 });
    expect(db.all('immunizations')).toMatchObject([
      { employee_id: 'emp-ana', vaccine_type: 'Influenza', dose: 1, administered_date: '2026-03-15', next_due_date: '2027-03-15', quarter: 'Q1' },
      { employee_id: 'emp-ben', vaccine_type: 'Influenza', dose: 1, administered_date: '2026-03-16', next_due_date: '2027-03-16', quarter: 'Q1' },
    ]);
  });

  it('saves exposure logs and pre-employment records into their own tables', async () => {
    const { db, service } = build();
    await service.commit(ADMIN, 'PEP', file('employee_id,exposure_date,exposure_type,prophylaxis_status\nVMMC-26-0001,2026-03-15,Needlestick injury,COMPLETED\n'));
    await service.commit(ADMIN, 'PRE_EMPLOYMENT', file('employee_id,fit_for_duty,cleared_on\nVMMC-26-0002,yes,2026-03-15\n'));
    expect(db.all('pep_logs')).toMatchObject([{ employee_id: 'emp-ana', exposure_type: 'Needlestick injury', prophylaxis_status: 'COMPLETED' }]);
    expect(db.all('pre_employment')).toMatchObject([{ employee_id: 'emp-ben', fit_for_duty: true, cleared_at: '2026-03-15T12:00:00.000Z' }]);
  });

  it('saves NOTHING when one row has an error, not even the good rows, and hands back the report', async () => {
    const { db, service } = build();
    const error = await service
      .commit(ADMIN, 'IMMUNIZATION', file(`${FLU}VMMC-99-9999,Influenza,1,2026-03-15,,\n`))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    const body = (error as BadRequestException).getResponse() as { message: string; report: { errors: { line: number }[]; canImport: boolean } };
    expect(body.message).toContain('nothing was imported');
    expect(body.report.errors.map((e) => e.line)).toEqual([4]);
    expect(db.all('immunizations')).toEqual([]);
  });

  it('checks again by itself: a file that was never checked is not trusted', async () => {
    const { db, service } = build();
    await expect(service.commit(ADMIN, 'IMMUNIZATION', file('employee_id,vaccine,dose,date_given\nVMMC-26-0003,Influenza,1,2026-03-15\n'))).rejects.toBeInstanceOf(BadRequestException);
    expect(db.all('immunizations')).toEqual([]);
  });

  it('importing the same file again adds nothing (a second import is refused as having nothing new)', async () => {
    const { db, service } = build();
    await service.commit(ADMIN, 'IMMUNIZATION', file(FLU));
    const error = await service.commit(ADMIN, 'IMMUNIZATION', file(FLU)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(((error as BadRequestException).getResponse() as { message: string }).message).toContain('nothing new to import');
    expect(db.all('immunizations')).toHaveLength(2);
  });

  it('adds only the new rows of a file that overlaps what is already there', async () => {
    const { db, service } = build();
    await service.commit(ADMIN, 'IMMUNIZATION', file(FLU));
    const result = await service.commit(ADMIN, 'IMMUNIZATION', file(`${FLU}VMMC-26-0001,Influenza,2,2026-09-15,,\n`));
    expect(result).toMatchObject({ added: 1, alreadyOnFile: 2 });
    expect(db.all('immunizations')).toHaveLength(3);
  });

  it('refuses a request to import a file that is already being imported, so a double click cannot save it twice', async () => {
    const { db, service } = build();
    const results = await Promise.allSettled([service.commit(ADMIN, 'IMMUNIZATION', file(FLU)), service.commit(ADMIN, 'IMMUNIZATION', file(FLU))]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect(db.all('immunizations')).toHaveLength(2);
  });

  it('lets the same file be imported again once the first import has finished or failed (the lock is released)', async () => {
    const { service } = build();
    await expect(service.commit(ADMIN, 'IMMUNIZATION', file('employee_id,vaccine,dose,date_given\nVMMC-99-9999,Influenza,1,2026-03-15\n'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.commit(ADMIN, 'IMMUNIZATION', file('employee_id,vaccine,dose,date_given\nVMMC-99-9999,Influenza,1,2026-03-15\n'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.commit(ADMIN, 'IMMUNIZATION', file(FLU))).resolves.toMatchObject({ added: 2 });
  });

  it('saves the rows in ONE insert, so a failure part-way saves none of them, and says nothing was added', async () => {
    const inserts: unknown[][] = [];
    const { service } = build((db) => ({
      from: (table: string) => {
        const real = db.client.from(table);
        if (table !== 'immunizations') return real;
        return new Proxy(real, {
          get: (target, prop) =>
            prop === 'insert'
              ? (rows: unknown[]) => {
                  inserts.push(rows);
                  return Promise.resolve({ data: null, error: { code: '53000', message: 'disk full' } });
                }
              : (target as unknown as Record<string, unknown>)[prop as string] instanceof Function
                ? ((target as unknown as Record<string, (...a: unknown[]) => unknown>)[prop as string]).bind(target)
                : (target as unknown as Record<string, unknown>)[prop as string],
        });
      },
    }));
    const error = await service.commit(ADMIN, 'IMMUNIZATION', file(FLU)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect((error as Error).message).toContain('nothing was added');
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toHaveLength(2);
  });

  it('sends no notice and writes no event: an import is silent, and the people are told only by the nightly scan', async () => {
    const { db, service } = build();
    await service.commit(ADMIN, 'IMMUNIZATION', file(FLU));
    expect(db.all('events')).toEqual([]);
  });
});

describe('ImportsService.kinds', () => {
  it("lists the kinds, the staff list first because the others need the people in it, with each one's columns", () => {
    const { service } = build();
    const kinds = service.kinds();
    expect(kinds.map((k) => k.kind)).toEqual(['STAFF', 'IMMUNIZATION', 'PEP', 'PRE_EMPLOYMENT']);
    expect(kinds[0].label).toBe('Staff list');
    expect(kinds[0].columns.filter((c) => c.required).map((c) => c.name)).toEqual(['employee_id', 'full_name', 'email', 'department', 'birth_date']);
    expect(kinds[1].columns.map((c) => [c.name, c.required])).toEqual([
      ['employee_id', true], ['vaccine', true], ['dose', true], ['date_given', true], ['next_due', false], ['quarter', false],
    ]);
  });

  it.each(['STAFF', 'IMMUNIZATION', 'PEP', 'PRE_EMPLOYMENT'] as const)(
    'the %s template the screen builds from these columns is a valid file whose example row is refused until it is replaced',
    async (kind) => {
      const { service } = build();
      const { columns } = service.kinds().find((k) => k.kind === kind)!;
      expect(columns.every((c) => c.help.length > 0)).toBe(true);
      const csv = columns.map((c) => c.name).join(',') + '\n' + columns.map((c) => c.example).join(',') + '\n';
      const report = await service.check(kind, file(csv));
      expect(report.rowsRead).toBe(1);
      expect(report.errors).toHaveLength(1);
      expect(report.errors[0]).toMatchObject({ line: 2, column: 'employee_id' });
    },
  );
});

describe('ImportsService: the staff list', () => {
  const TODAY = new Date('2026-12-09T02:00:00.000Z'); // 9 December 2026 in Manila
  beforeEach(() => jest.useFakeTimers().setSystemTime(TODAY));
  afterEach(() => jest.useRealTimers());

  const HEAD = 'employee_id,full_name,email,department,birth_date,date_hired\n';
  const maria = (birth = '1990-03-15', hired = '2024-06-01', department = 'PUL') =>
    file(`${HEAD}VMMC-26-0100,Maria Santos,maria@example.com,${department},${birth},${hired}\n`);

  function hospital(settings: Record<string, string> = {}, wrap?: (db: InMemoryDatabase) => unknown) {
    const db = new InMemoryDatabase();
    db.seed('departments', { id: 'dep-pul', name: 'Pulmonary Medicine', code: 'PUL' });
    db.seed('departments', { id: 'dep-nep', name: 'Nephrology', code: 'NEP' });
    db.seed('sla_definitions', { id: 'sla-ape', name: 'APE', tracking_type: 'APE' });
    return { db, ...serviceOver(wrap ? wrap(db) : db.client, settings) };
  }
  const person = (db: InMemoryDatabase) => db.all('employees').find((e) => e.employee_id === 'VMMC-26-0100')!;
  const exams = (db: InMemoryDatabase) =>
    db.all('compliance_records').map((r) => [r.cycle_year, r.due_date]).sort();
  /** A reminder the daily check already sent about the person's only exam record. */
  const remind = (db: InMemoryDatabase) => {
    const record = db.all('compliance_records')[0];
    db.seed('events', { employee_id: record.employee_id, compliance_record_id: record.id, event_type: 'WARNING', event_subtype: 'SLA_BREACH', message: 'Overdue' });
  };

  it('a check saves nothing', async () => {
    const { db, service } = hospital();
    const report = await service.check('STAFF', maria());
    expect(report).toMatchObject({ kind: 'STAFF', label: 'Staff list', willAdd: 1, willUpdate: 0, corrections: [], errors: [], canImport: true });
    expect(db.all('employees')).toEqual([]);
    expect(db.all('compliance_records')).toEqual([]);
  });

  it('adds the person as active staff with no account, and gives them an exam record at once', async () => {
    const { db, service, records } = hospital();
    await records.ensureCurrentCycleRecords(); // someone already opened the registry today
    const result = await service.commit(ADMIN, 'STAFF', maria());
    expect(result).toEqual({ kind: 'STAFF', label: 'Staff list', added: 1, updated: 0, alreadyOnFile: 0, examsToCheck: 0 });
    expect(person(db)).toMatchObject({ full_name: 'Maria Santos', email: 'maria@example.com', department_id: 'dep-pul', role: 'STAFF', employment_status: 'ACTIVE', job_title: 'Pulmonary Medicine Staff' });
    expect(person(db).auth_user_id ?? null).toBeNull();
    expect(exams(db)).toEqual([[2026, '2026-03-31']]);
    expect(db.all('events')).toEqual([]);
  });

  it('makes the exam record again when the hire date is corrected, so a deadline from before they joined goes away', async () => {
    const { db, service } = hospital();
    await service.commit(ADMIN, 'STAFF', maria());
    const check = await service.check('STAFF', maria('1990-03-15', '2026-06-01'));
    expect(check).toMatchObject({ willAdd: 0, willUpdate: 1, canImport: true });
    expect(check.corrections[0].summary).toBe('date hired: 2024-06-01 → 2026-06-01');

    const result = await service.commit(ADMIN, 'STAFF', maria('1990-03-15', '2026-06-01'));
    expect(result).toMatchObject({ added: 0, updated: 1, examsToCheck: 0 });
    expect(person(db).date_hired).toBe('2026-06-01');
    expect(exams(db)).toEqual([[2027, '2027-03-31']]);
  });

  it('makes it again when the birth date is corrected', async () => {
    const { db, service } = hospital();
    await service.commit(ADMIN, 'STAFF', maria());
    await service.commit(ADMIN, 'STAFF', maria('1990-05-15'));
    expect(exams(db)).toEqual([[2026, '2026-05-31']]);
  });

  it('keeps a record a reminder was already sent about, with its dates moved', async () => {
    const { db, service } = hospital();
    await service.commit(ADMIN, 'STAFF', maria());
    remind(db);
    const kept = db.all('compliance_records')[0].id;
    const result = await service.commit(ADMIN, 'STAFF', maria('1990-05-15'));
    expect(result).toMatchObject({ updated: 1, examsToCheck: 0 });
    expect(db.all('compliance_records')).toMatchObject([{ id: kept, due_date: '2026-05-31', status: 'OVERDUE' }]);
    expect(db.all('events')).toHaveLength(1);
  });

  it('says so when a record it had to keep is one the corrected hire date means they do not owe', async () => {
    const { db, service } = hospital();
    await service.commit(ADMIN, 'STAFF', maria());
    remind(db);
    const result = await service.commit(ADMIN, 'STAFF', maria('1990-03-15', '2026-06-01'));
    expect(result.examsToCheck).toBe(1);
    expect(exams(db)).toEqual([[2026, '2026-03-31'], [2027, '2027-03-31']]);
  });

  it('leaves the exam record alone when only the department changes', async () => {
    const { db, service } = hospital();
    await service.commit(ADMIN, 'STAFF', maria());
    const before = db.all('compliance_records');
    await service.commit(ADMIN, 'STAFF', maria('1990-03-15', '2024-06-01', 'NEP'));
    expect(person(db)).toMatchObject({ department_id: 'dep-nep', job_title: 'Nephrology Staff' });
    expect(db.all('compliance_records')).toEqual(before);
  });

  it('does not change someone who has signed up, and has nothing to import when that is all the file holds', async () => {
    const { db, service } = hospital();
    await service.commit(ADMIN, 'STAFF', maria());
    db.rows('employees')[0].auth_user_id = 'auth-1';
    const report = await service.check('STAFF', maria('1990-05-15'));
    expect(report).toMatchObject({ willAdd: 0, willUpdate: 0, canImport: false });
    expect(report.warnings[0].message).toContain('has already signed up');
    expect(report.notes[0]).toContain('adds nobody and corrects nobody');
    await expect(service.commit(ADMIN, 'STAFF', maria('1990-05-15'))).rejects.toThrow(BadRequestException);
    expect(person(db).birth_date).toBe('1990-03-15');
  });

  it('saves nobody when one line is wrong', async () => {
    const { db, service } = hospital();
    const two = file(`${HEAD}VMMC-26-0100,Maria Santos,maria@example.com,PUL,1990-03-15,\nVMMC-26-0101,Jose Rizal,not-an-email,PUL,1991-04-01,\n`);
    await expect(service.commit(ADMIN, 'STAFF', two)).rejects.toThrow(BadRequestException);
    expect(db.all('employees')).toEqual([]);
    expect(db.all('compliance_records')).toEqual([]);
  });

  it('saves nobody when the database refuses the list, and says so', async () => {
    const { db, service } = hospital({}, (database) => ({
      from: (table: string) => {
        const query = database.client.from(table);
        if (table === 'employees') {
          query.upsert = () => Promise.resolve({ data: null, error: { code: '53000', message: 'disk full' } }) as never;
        }
        return query;
      },
    }));
    const error = await service.commit(ADMIN, 'STAFF', maria()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect((error as Error).message).toContain('nothing was added');
    expect(db.all('compliance_records')).toEqual([]);
  });

  it('still reports the people as saved when their exam records cannot be redone, and says to look at them', async () => {
    const { db, service, records } = hospital();
    await service.commit(ADMIN, 'STAFF', maria());
    jest.spyOn(records, 'redoExamRecords').mockRejectedValue(new Error('down'));
    const result = await service.commit(ADMIN, 'STAFF', maria('1990-05-15'));
    expect(result).toMatchObject({ updated: 1, examsToCheck: 1 });
    expect(person(db).birth_date).toBe('1990-05-15');
  });

  it('warns about the daily reminders, or says they are switched off', async () => {
    expect((await hospital().service.check('STAFF', maria())).notes.join(' ')).toContain('8 a.m.');
    expect((await hospital({ SCAN_PAUSED: 'True ' }).service.check('STAFF', maria())).notes.join(' ')).toContain('Reminders are switched off');
  });
});

describe('ImportsService.commit: two imports of the same rows at the same moment (HANDOFF row 30)', () => {
  // The lock that stops one file being imported twice lives in one server's memory. Two servers on one database each get past
  // it, so the database's own rule (migration 20261210010000_immunization_dose_unique.sql) is what keeps the doses single.
  it('saves the rows once, and tells the second import so instead of saying it could not be saved', async () => {
    const { db, service } = build();
    const sameRowsOtherBytes = FLU.replace(/\n/g, '\r\n'); // a different file hash, so this server's own lock does not catch it

    const results = await Promise.allSettled([
      service.commit(ADMIN, 'IMMUNIZATION', file(FLU)),
      service.commit(ADMIN, 'IMMUNIZATION', file(sameRowsOtherBytes)),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(ConflictException);
    expect((refused.reason as ConflictException).message).toContain('nothing was added');
    expect(db.all('immunizations')).toHaveLength(2);
  });
});
