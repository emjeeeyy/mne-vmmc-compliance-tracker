import type { EmployeeContext } from '../auth/types/role';
import { SlaSettingsService } from '../compliance/sla-settings.service';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { DashboardService } from './dashboard.service';
import type { StaffOverview } from './types';
import { exposureFollowUp, nextDose } from './upcoming';

const TODAY = '2027-01-05';

const dose = (vaccine: string, given: string, next: string | null, n = 1) => ({
  vaccine_type: vaccine,
  dose: n,
  administered_date: given,
  quarter: null,
  next_due_date: next,
});

describe('nextDose: the next vaccine date to plan for', () => {
  it('is the soonest date still ahead, with its vaccine', () => {
    const doses = [dose('Influenza', '2026-06-01', '2027-06-01'), dose('Hepatitis B', '2026-12-01', '2027-01-20')];
    expect(nextDose(doses, TODAY)).toEqual({ vaccine: 'Hepatitis B', date: '2027-01-20' });
  });

  it('counts a date of today', () => {
    expect(nextDose([dose('Influenza', '2026-01-05', TODAY)], TODAY)).toEqual({ vaccine: 'Influenza', date: TODAY });
  });

  it('listens only to the latest dose of each vaccine, however the name is typed', () => {
    const doses = [dose('Hepatitis B', '2026-10-01', '2027-02-01', 2), dose('hepatitis b ', '2026-12-01', null, 3)];
    expect(nextDose(doses, TODAY)).toBeNull();
  });

  it('leaves a date already past to the Immunization row, which says it is due', () => {
    expect(nextDose([dose('Influenza', '2026-01-01', '2027-01-04')], TODAY)).toBeNull();
  });

  it('is nothing when nothing is on file', () => {
    expect(nextDose([], TODAY)).toBeNull();
  });
});

describe('exposureFollowUp: the person’s own open post-exposure follow-up', () => {
  const log = (prophylaxis_status: string, follow_up_date: string | null) => ({ prophylaxis_status, follow_up_date });

  it('is the earliest follow-up of an exposure still being followed', () => {
    expect(exposureFollowUp([log('PENDING', '2027-02-01'), log('IN_PROGRESS', '2027-01-12')], TODAY)).toEqual({ date: '2027-01-12', overdue: false });
  });

  it('says when the date has passed, and today has not', () => {
    expect(exposureFollowUp([log('IN_PROGRESS', '2027-01-04')], TODAY)).toEqual({ date: '2027-01-04', overdue: true });
    expect(exposureFollowUp([log('IN_PROGRESS', TODAY)], TODAY)).toEqual({ date: TODAY, overdue: false });
  });

  it('says nothing for finished or declined exposures, or ones with no date', () => {
    expect(exposureFollowUp([log('COMPLETED', '2027-01-12'), log('DECLINED', '2027-01-12'), log('PENDING', null)], TODAY)).toBeNull();
  });
});

describe('GET /dashboard/overview: coming up', () => {
  const staff = { id: 'emp-1', employeeId: 'VMMC-1', departmentId: 'dept-1', role: 'STAFF' } as EmployeeContext;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-05T02:00:00.000Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function world() {
    const db = new InMemoryDatabase();
    db.seed('departments', { id: 'dept-1', name: 'Nursing', code: 'NUR' });
    for (const id of ['emp-1', 'emp-2']) {
      db.seed('employees', { id, employee_id: `VMMC-${id}`, full_name: id, department_id: 'dept-1', employment_status: 'ACTIVE', role: 'STAFF' });
    }
    db.seed('immunizations', { employee_id: 'emp-1', ...dose('Influenza', '2026-06-01', '2027-03-01') });
    db.seed('immunizations', { employee_id: 'emp-2', ...dose('Tetanus', '2026-06-01', '2027-01-06') });
    db.seed('pep_logs', { employee_id: 'emp-1', exposure_date: '2026-12-20', exposure_type: 'Needlestick', prophylaxis_status: 'IN_PROGRESS', follow_up_date: '2027-01-12' });
    db.seed('pep_logs', { employee_id: 'emp-2', exposure_date: '2026-12-20', exposure_type: 'Splash', prophylaxis_status: 'IN_PROGRESS', follow_up_date: '2027-01-06' });
    return db;
  }

  const overview = async (client: unknown) => {
    const supabase = { getClient: () => client } as unknown as SupabaseService;
    return (await new DashboardService(supabase, new SlaSettingsService(supabase)).getOverview(staff)) as StaffOverview;
  };

  it('sends the person’s own dates only, and nothing about the exposure itself', async () => {
    const o = await overview(world().client);
    expect(o.upcoming).toEqual({
      nextDose: { vaccine: 'Influenza', date: '2027-03-01' },
      exposureFollowUp: { date: '2027-01-12', overdue: false },
    });
    expect(JSON.stringify(o)).not.toMatch(/Needlestick|Splash|IN_PROGRESS|2026-12-20|Tetanus/);
  });

  it.each(['pep_logs', 'immunizations'])('fails the request rather than showing "nothing coming" when %s cannot be read', async (unreadable) => {
    const db = world();
    const broken: Record<string, unknown> = {};
    Object.assign(broken, {
      select: () => broken,
      eq: () => broken,
      order: () => broken,
      returns: () => broken,
      then: (resolve: (value: unknown) => void) => resolve({ data: null, error: new Error(`${unreadable} unreachable`) }),
    });
    const client = { from: (table: string) => (table === unreadable ? broken : db.client.from(table)) };
    await expect(overview(client)).rejects.toThrow(`${unreadable} unreachable`);
  });

  // One table holds all three kinds of upload, so only the query for one kind is made to fail.
  it.each(['HEPB_TITER', 'IMMUNIZATION'])('fails the request rather than showing "None on file" when the %s uploads cannot be read', async (docType) => {
    const db = world();
    const from = (table: string) => {
      const real = db.client.from(table);
      if (table !== 'documents') return real;
      let doomed = false;
      const query: Record<string, unknown> = {};
      Object.assign(query, {
        select: (columns: string) => (real.select(columns), query),
        eq: (column: string, value: unknown) => {
          if (column === 'doc_type' && value === docType) doomed = true;
          real.eq(column, value);
          return query;
        },
        order: (column: string, options: { ascending?: boolean }) => (real.order(column, options), query),
        returns: () => query,
        then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) =>
          doomed ? resolve({ data: null, error: new Error(`${docType} unreachable`) }) : real.then(resolve, reject),
      });
      return query;
    };
    await expect(overview({ from })).rejects.toThrow(`${docType} unreachable`);
  });
});
