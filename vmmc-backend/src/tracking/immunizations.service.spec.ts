import { BadRequestException, ConflictException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { ImmunizationsService } from './immunizations.service';

const flu = {
  vaccine_type: 'Influenza',
  dose: 1,
  administered_date: '2026-11-20',
  next_due_date: '2027-11-20',
  quarter: 'Q4',
};

function build() {
  const db = new InMemoryDatabase();
  db.seed('employees', {
    id: 'emp-ana',
    employee_id: 'VMMC-26-0001',
    full_name: 'Ana Reyes',
  });
  const service = new ImmunizationsService({
    getClient: () => db.client,
  } as unknown as SupabaseService);
  return { db, service };
}

describe('ImmunizationsService.createFromDocument: a dose recorded from an uploaded certificate', () => {
  it('writes the dose for the person, linked to the certificate it came from', async () => {
    const { db, service } = build();

    const result = await service.createFromDocument('emp-ana', 'doc-1', flu);

    expect(result.created).toBe(true);
    expect(db.all('immunizations')).toEqual([
      { id: result.id, employee_id: 'emp-ana', document_id: 'doc-1', ...flu },
    ]);
  });

  it('one certificate can produce only one dose: a second attempt finds the first and brings it up to date with the new reading', async () => {
    const { db, service } = build();
    const first = await service.createFromDocument('emp-ana', 'doc-1', flu);

    const second = await service.createFromDocument('emp-ana', 'doc-1', {
      ...flu,
      dose: 2,
      next_due_date: null,
    });

    expect(second).toEqual({ id: first.id, created: false });
    expect(db.all('immunizations')).toHaveLength(1);
    expect(db.all('immunizations')[0]).toMatchObject({
      dose: 2,
      next_due_date: null,
    });
  });

  it('different certificates make different doses, and doses entered directly (no certificate) never collide', async () => {
    const { db, service } = build();
    await service.createFromDocument('emp-ana', 'doc-1', flu);
    await service.createFromDocument('emp-ana', 'doc-2', { ...flu, dose: 2 });
    await service.create('emp-ana', {
      vaccineType: 'BCG',
      dose: 1,
      administeredDate: '2026-01-02',
    });
    await service.create('emp-ana', {
      vaccineType: 'BCG',
      dose: 2,
      administeredDate: '2026-02-02',
    });

    expect(db.all('immunizations')).toHaveLength(4);
  });

  it('raises the database message for any other failure, and writes nothing', async () => {
    const { db, service } = build();

    // A column the table does not have is refused like the real database refuses it.
    await expect(
      service.createFromDocument('emp-ana', 'doc-1', {
        ...flu,
        nope: 1,
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.all('immunizations')).toHaveLength(0);
  });
});

describe('ImmunizationsService.removeFromDocument: taking back a dose whose approval could not be saved', () => {
  it('removes only the dose that came from that certificate', async () => {
    const { db, service } = build();
    await service.createFromDocument('emp-ana', 'doc-1', flu);
    const other = await service.createFromDocument('emp-ana', 'doc-2', {
      ...flu,
      dose: 2,
    });
    const direct = await service.create('emp-ana', {
      vaccineType: 'BCG',
      dose: 1,
      administeredDate: '2026-01-02',
    });

    await service.removeFromDocument('doc-1');

    expect(db.all('immunizations').map((row) => row.id)).toEqual([
      other.id,
      (direct as { id: string }).id,
    ]);
  });
});

describe('ImmunizationsService.findOverdueDoses: the nightly scan', () => {
  const seedDose = (db: InMemoryDatabase, over: Record<string, unknown>) =>
    db.seed('immunizations', { employee_id: 'emp-ana', vaccine_type: 'Hepatitis B', dose: 1, administered_date: '2020-01-01', next_due_date: '2020-02-01', ...over });

  it('reports a person\'s latest dose of a vaccine when it is past its next-due date', async () => {
    const { db, service } = build();
    seedDose(db, {});
    expect((await service.findOverdueDoses()).map((d) => d.vaccine_type)).toEqual(['Hepatitis B']);
  });

  it('does not report an old overdue dose once a newer dose of the same vaccine supersedes it', async () => {
    const { db, service } = build();
    seedDose(db, {});
    seedDose(db, { dose: 2, administered_date: '2026-01-01', next_due_date: '2999-01-01' });
    expect(await service.findOverdueDoses()).toEqual([]);
  });

  it('counts "Hepatitis B", "hepatitis b" and " Hepatitis  B " as one vaccine, as the registry does, so a newer dose written differently still supersedes', async () => {
    const { db, service } = build();
    seedDose(db, { vaccine_type: 'Hepatitis B' });
    seedDose(db, { vaccine_type: ' hepatitis   b ', dose: 2, administered_date: '2026-01-01', next_due_date: '2999-01-01' });
    expect(await service.findOverdueDoses()).toEqual([]);
  });

  it('still keeps two different vaccines apart', async () => {
    const { db, service } = build();
    seedDose(db, { vaccine_type: 'Hepatitis B' });
    seedDose(db, { vaccine_type: 'Influenza', dose: 1, administered_date: '2026-01-01', next_due_date: '2999-01-01' });
    expect((await service.findOverdueDoses()).map((d) => d.vaccine_type)).toEqual(['Hepatitis B']);
  });

  // HANDOFF row 34: the database answers at most 1,000 rows to one request and says nothing when it cuts. The scan reads
  // newest first, so the doses cut off are the OLDEST, which are exactly the ones that are overdue.
  it('still finds a person whose only dose is old and overdue when more than 1,000 other doses are on file', async () => {
    const { db, service } = build();
    for (let i = 0; i < 1_100; i++) {
      seedDose(db, { employee_id: `someone-else-${i}`, administered_date: '2026-03-01', next_due_date: '2999-01-01' });
    }
    seedDose(db, { employee_id: 'emp-ana' });

    const overdue = await service.findOverdueDoses();

    expect(overdue.map((d) => d.employee_id)).toEqual(['emp-ana']);
  });
});

describe('ImmunizationsService: the same dose twice (HANDOFF row 30)', () => {
  // Nothing stopped one dose being saved twice: a double click, a retried request, or two imports of the same file at once.
  // The database now refuses it (migration 20261210010000_immunization_dose_unique.sql) and the service says so in plain words.
  const dto = { vaccineType: 'Hepatitis B', dose: 1, administeredDate: '2026-03-15' };
  const ALREADY = 'Dose 1 of Hepatitis B given on 2026-03-15 is already recorded for this person.';

  it('records a dose once, and refuses the same dose again however the vaccine is capitalised or spaced', async () => {
    const { db, service } = build();
    await service.create('emp-ana', dto);

    await expect(service.create('emp-ana', dto)).rejects.toThrow(new ConflictException(ALREADY));
    await expect(service.create('emp-ana', { ...dto, vaccineType: '  hepatitis   b ' })).rejects.toBeInstanceOf(ConflictException);

    expect(db.all('immunizations')).toHaveLength(1);
  });

  it('names the vaccine tidily in the message, however many spaces it was typed with', async () => {
    const { service } = build();
    await service.create('emp-ana', dto);

    await expect(service.create('emp-ana', { ...dto, vaccineType: '  hepatitis   b ' })).rejects.toThrow(
      new ConflictException('Dose 1 of hepatitis b given on 2026-03-15 is already recorded for this person.'),
    );
    await expect(
      service.createFromDocument('emp-ana', 'doc-1', { vaccine_type: ' HEPATITIS    B', dose: 1, administered_date: '2026-03-15', next_due_date: null, quarter: null }),
    ).rejects.toThrow(new ConflictException('Dose 1 of HEPATITIS B given on 2026-03-15 is already recorded for this person.'));
  });

  it('two clicks at the same moment record it once', async () => {
    const { db, service } = build();

    const results = await Promise.allSettled([service.create('emp-ana', dto), service.create('emp-ana', dto)]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: expect.any(ConflictException) });
    expect(db.all('immunizations')).toHaveLength(1);
  });

  it('still records another dose, another date, another vaccine, or the same dose for another person', async () => {
    const { db, service } = build();
    db.seed('employees', { id: 'emp-ben', employee_id: 'VMMC-26-0002', full_name: 'Ben Cruz' });
    await service.create('emp-ana', dto);

    await service.create('emp-ana', { ...dto, dose: 2 });
    await service.create('emp-ana', { ...dto, administeredDate: '2026-03-16' });
    await service.create('emp-ana', { ...dto, vaccineType: 'Influenza' });
    await service.create('emp-ben', dto);

    expect(db.all('immunizations')).toHaveLength(5);
  });

  it('an approved certificate for a dose that is already recorded is refused the same way, not with a database message', async () => {
    const { db, service } = build();
    await service.create('emp-ana', dto);

    await expect(
      service.createFromDocument('emp-ana', 'doc-1', { vaccine_type: 'hepatitis b', dose: 1, administered_date: '2026-03-15', next_due_date: null, quarter: null }),
    ).rejects.toThrow(new ConflictException('Dose 1 of hepatitis b given on 2026-03-15 is already recorded for this person.'));

    expect(db.all('immunizations')).toHaveLength(1);
  });
});
