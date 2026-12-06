import { BadRequestException } from '@nestjs/common';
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
});
