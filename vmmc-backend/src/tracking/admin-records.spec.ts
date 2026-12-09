import { BadRequestException } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { ImmunizationsService } from './immunizations.service';
import { PepLogsService } from './pep-logs.service';
import { PreEmploymentService } from './pre-employment.service';

function build() {
  const db = new InMemoryDatabase();
  db.seed('employees', { id: 'emp-ana', employee_id: 'VMMC-26-0001', full_name: 'Ana Reyes', role: 'STAFF' });
  db.seed('employees', { id: 'emp-head', employee_id: 'VMMC-26-0002', full_name: 'Hilda Head', role: 'UNIT_HEAD' });
  db.seed('employees', { id: 'emp-admin', employee_id: 'VMMC-26-0004', full_name: 'Hana Santos', role: 'ADMIN' });
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;
  return {
    db,
    immunizations: new ImmunizationsService(supabase),
    pep: new PepLogsService(supabase),
    preEmployment: new PreEmploymentService(supabase),
  };
}
type Services = ReturnType<typeof build>;

const WRITES: [string, string, (s: Services, id: string) => Promise<unknown>][] = [
  ['a vaccine dose', 'immunizations', (s, id) => s.immunizations.create(id, { vaccineType: 'Influenza', dose: 1, administeredDate: '2026-03-15' })],
  ['an exposure log', 'pep_logs', (s, id) => s.pep.create(id, { exposureDate: '2026-03-15', exposureType: 'Needlestick injury' })],
  ['a pre-employment clearance', 'pre_employment', (s, id) => s.preEmployment.upsert(id, { fitForDuty: true })],
];

describe('Health records are never added for an administrator (common/screened.ts)', () => {
  it.each(WRITES)('refuses %s for an administrator, in plain words, and writes nothing', async (_what, table, write) => {
    const services = build();

    await expect(write(services, 'emp-admin')).rejects.toThrow(
      new BadRequestException('Administrators are not monitored, so no health record is kept for them.'),
    );
    expect(services.db.all(table)).toHaveLength(0);
  });

  it.each(WRITES)('still takes %s for staff and for a unit head', async (_what, table, write) => {
    const services = build();

    await write(services, 'emp-ana');
    await write(services, 'emp-head');

    expect(services.db.all(table).map((row) => row.employee_id)).toEqual(['emp-ana', 'emp-head']);
  });
});
