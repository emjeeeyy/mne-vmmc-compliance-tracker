import {
  ForbiddenException,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { EscalationsService } from './escalations.service';

/**
 * The escalation: who it is opened for, who is told, and who may acknowledge and resolve it (paper pp.10, 12, 50 and
 * §3.3.1.1). Runs the real service over the in-memory database, so the rows it writes are the rows checked.
 */

// 1 July 2026. The deadline of the record below was 30 June, so a breach raised now is one day late.
const NOW = new Date('2026-07-01T00:00:00.000Z');

const as = (id: string, role: EmployeeContext['role']) =>
  ({ id, role }) as EmployeeContext;
const head = as('emp-head', 'UNIT_HEAD');
const otherHead = as('emp-head-2', 'UNIT_HEAD');
const admin = as('emp-admin', 'ADMIN');

function build(
  options: { headActive?: boolean; unitHeadId?: string | null } = {},
) {
  const db = new InMemoryDatabase();
  const service = new EscalationsService({
    getClient: () => db.client,
  } as unknown as SupabaseService);

  const unitHeadId =
    options.unitHeadId === undefined ? 'emp-head' : options.unitHeadId;
  db.seed('departments', {
    id: 'dept-onc',
    name: 'Oncology',
    code: 'ONC',
    unit_head_id: unitHeadId,
  });
  db.seed('departments', {
    id: 'dept-hr',
    name: 'Human Resources',
    code: 'HR',
  });
  db.seed('sla_definitions', {
    id: 'sla-ape',
    name: 'APE',
    tracking_type: 'APE',
  });

  const person = (
    id: string,
    name: string,
    role: string,
    department: string,
    extra: Record<string, unknown> = {},
  ) =>
    db.seed('employees', {
      id,
      employee_id: `VMMC-${id}`,
      full_name: name,
      email: `${id}@example.test`,
      role,
      department_id: department,
      birth_date: '1990-06-20',
      ...extra,
    });
  person('emp-ana', 'Ana Reyes', 'STAFF', 'dept-onc', {
    created_at: '2026-01-05T00:00:00.000Z',
  });
  person('emp-head', 'Dr. Santos', 'UNIT_HEAD', 'dept-onc', {
    created_at: '2026-01-02T00:00:00.000Z',
    employment_status: options.headActive === false ? 'INACTIVE' : 'ACTIVE',
  });
  person('emp-head-2', 'Dr. Uy', 'UNIT_HEAD', 'dept-onc', {
    created_at: '2026-01-03T00:00:00.000Z',
  });
  person('emp-admin', 'Dr. Lim', 'ADMIN', 'dept-hr', {
    created_at: '2026-01-01T00:00:00.000Z',
  });
  person('emp-admin-2', 'Ms. Tan', 'ADMIN', 'dept-hr', {
    created_at: '2026-01-04T00:00:00.000Z',
  });

  db.seed('compliance_records', {
    id: 'rec-ana',
    employee_id: 'emp-ana',
    sla_definition_id: 'sla-ape',
    cycle_year: 2026,
    birthday_date: '2026-06-20',
    window_open_date: '2026-06-06',
    due_date: '2026-06-30',
    status: 'OVERDUE',
  });
  const breach = db.seed('events', {
    id: 'evt-breach',
    employee_id: 'emp-ana',
    compliance_record_id: 'rec-ana',
    event_type: 'EXCEPTION',
    event_subtype: 'SLA_BREACH',
    severity: 2,
    message: 'Birth-month deadline passed with no approved clearance.',
  });
  const event = {
    id: breach.id as string,
    employee_id: 'emp-ana',
    compliance_record_id: 'rec-ana',
    event_subtype: 'SLA_BREACH',
  };
  return { db, service, event };
}

let errorLog: jest.SpyInstance;
let warnLog: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      'nextTick',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'hrtime',
      'performance',
    ],
  });
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  warnLog = jest
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);
  errorLog = jest
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('EscalationsService.createForEvent: who is told', () => {
  it('opens the escalation for the unit head and tells the unit head and every administrator, each once', async () => {
    const { db, service, event } = build();

    const opened = await service.createForEvent(event);

    expect(opened).not.toBeNull();
    expect(opened!.recipients.map((r) => [r.id, r.role])).toEqual([
      ['emp-head', 'UNIT_HEAD'],
      ['emp-admin', 'ADMIN'],
      ['emp-admin-2', 'ADMIN'],
    ]);
    expect(opened!.subject).toEqual({
      id: 'emp-ana',
      employeeId: 'VMMC-emp-ana',
      fullName: 'Ana Reyes',
      departmentName: 'Oncology',
    });
    expect(opened!.dueDate).toBe('2026-06-30');

    const rows = db.all('escalations');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: opened!.escalationId,
      event_id: 'evt-breach',
      employee_id: 'emp-ana',
      escalated_to_id: 'emp-head',
      status: 'OPEN',
      breach_duration_days: 1,
    });
    expect(errorLog).not.toHaveBeenCalled();
  });

  it('does not tell the staff member the escalation is about, and does not tell anyone twice', async () => {
    const { db, service, event } = build();
    // Even an administrator is never on the list for an escalation that is about themselves.
    db.rows('employees').find((e) => e.id === 'emp-ana')!.role = 'ADMIN';

    const opened = await service.createForEvent(event);

    expect(opened!.recipients.map((r) => r.id)).not.toContain('emp-ana');
    const ids = opened!.recipients.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('tells a unit head who is also an administrator only once', async () => {
    const { db, service, event } = build();
    db.rows('employees').find((e) => e.id === 'emp-head')!.role = 'ADMIN';

    const opened = await service.createForEvent(event);

    expect(opened!.recipients.map((r) => r.id)).toEqual([
      'emp-head',
      'emp-admin',
      'emp-admin-2',
    ]);
    expect(opened!.recipients[0].role).toBe('ADMIN');
  });

  it('leaves out an administrator who is not active', async () => {
    const { db, service, event } = build();
    db
      .rows('employees')
      .find((e) => e.id === 'emp-admin-2')!.employment_status = 'INACTIVE';

    const opened = await service.createForEvent(event);

    expect(opened!.recipients.map((r) => r.id)).toEqual([
      'emp-head',
      'emp-admin',
    ]);
  });

  it('still opens the escalation, for the first administrator, when the department has no unit head', async () => {
    // The old code opened nothing at all here, so the administrator never saw the breach.
    const { db, service, event } = build({ unitHeadId: null });

    const opened = await service.createForEvent(event);

    expect(opened!.recipients.map((r) => r.id)).toEqual([
      'emp-admin',
      'emp-admin-2',
    ]);
    expect(db.all('escalations')[0].escalated_to_id).toBe('emp-admin');
    expect(warnLog).toHaveBeenCalled();
  });

  it('treats a unit head who is not active as no head', async () => {
    const { db, service, event } = build({ headActive: false });

    const opened = await service.createForEvent(event);

    expect(opened!.recipients.map((r) => r.id)).toEqual([
      'emp-admin',
      'emp-admin-2',
    ]);
    expect(db.all('escalations')[0].escalated_to_id).toBe('emp-admin');
  });

  it('hands a unit head’s own breach to an administrator instead of escalating it to themselves', async () => {
    const { db, service } = build();
    db.seed('compliance_records', {
      id: 'rec-head',
      employee_id: 'emp-head',
      sla_definition_id: 'sla-ape',
      cycle_year: 2026,
      birthday_date: '2026-06-20',
      window_open_date: '2026-06-06',
      due_date: '2026-06-30',
    });
    db.seed('events', {
      id: 'evt-head',
      employee_id: 'emp-head',
      compliance_record_id: 'rec-head',
      event_type: 'EXCEPTION',
      event_subtype: 'SLA_BREACH',
      message: 'x',
    });

    const opened = await service.createForEvent({
      id: 'evt-head',
      employee_id: 'emp-head',
      compliance_record_id: 'rec-head',
      event_subtype: 'SLA_BREACH',
    });

    expect(opened!.recipients.map((r) => r.id)).toEqual([
      'emp-admin',
      'emp-admin-2',
    ]);
    expect(db.all('escalations')[0].escalated_to_id).toBe('emp-admin');
  });

  it('opens nothing and tells no one when the same event is escalated a second time', async () => {
    const { db, service, event } = build();

    const first = await service.createForEvent(event);
    const second = await service.createForEvent(event);

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(db.all('escalations')).toHaveLength(1);
    expect(errorLog).not.toHaveBeenCalled(); // the unique rule working is not a failure
  });

  it('records no days late for an escalation that is not a missed deadline, but still reports the deadline', async () => {
    const { db, service } = build();
    db.seed('events', {
      id: 'evt-clinical',
      employee_id: 'emp-ana',
      compliance_record_id: 'rec-ana',
      event_type: 'EXCEPTION',
      event_subtype: 'CLINICAL_ALERT',
      message: 'x',
    });

    const opened = await service.createForEvent({
      id: 'evt-clinical',
      employee_id: 'emp-ana',
      compliance_record_id: 'rec-ana',
      event_subtype: 'CLINICAL_ALERT',
    });

    expect(opened!.dueDate).toBe('2026-06-30');
    expect(db.all('escalations')[0].breach_duration_days).toBeNull();
  });

  it('reports an error and opens nothing when there is no unit head and no administrator at all', async () => {
    const { db, service, event } = build({ unitHeadId: null });
    for (const row of db.rows('employees'))
      if (row.role === 'ADMIN') row.employment_status = 'INACTIVE';

    const opened = await service.createForEvent(event);

    expect(opened).toBeNull();
    expect(db.all('escalations')).toHaveLength(0);
    expect(errorLog).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an employee that does not exist', async () => {
    const { db, service } = build();

    const opened = await service.createForEvent({
      id: 'evt-x',
      employee_id: 'nobody',
      compliance_record_id: null,
      event_subtype: 'SLA_BREACH',
    });

    expect(opened).toBeNull();
    expect(db.all('escalations')).toHaveLength(0);
  });
});

describe('EscalationsService: who may acknowledge and resolve', () => {
  async function opened() {
    const w = build();
    await w.service.createForEvent(w.event);
    const id = w.db.all('escalations')[0].id as string;
    const row = () => w.db.all('escalations')[0];
    return { ...w, id, row };
  }

  it('lets the unit head the escalation went to acknowledge it, and stamps the time', async () => {
    const { service, id, row } = await opened();

    await service.acknowledge(head, id);

    expect(row().status).toBe('ACKNOWLEDGED');
    expect(row().acknowledged_at).toBe(NOW.toISOString());
  });

  it('refuses a different unit head', async () => {
    const { service, id, row } = await opened();

    await expect(service.acknowledge(otherHead, id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(row().status).toBe('OPEN');
  });

  it('lets an administrator acknowledge any escalation, for a department whose head is away', async () => {
    const { service, id, row } = await opened();

    await service.acknowledge(admin, id);

    expect(row().status).toBe('ACKNOWLEDGED');
  });

  it('does not let a unit head resolve, even their own escalation', async () => {
    const { service, id, row } = await opened();

    await expect(service.resolve(head, id)).rejects.toThrow(
      'Only an administrator can resolve an escalation.',
    );
    expect(row().status).toBe('OPEN');
    expect(row().resolved_at).toBeNull();

    await service.acknowledge(head, id);
    await expect(service.resolve(head, id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(row().status).toBe('ACKNOWLEDGED');
  });

  it('lets an administrator resolve one that is open or already acknowledged', async () => {
    const first = await opened();
    await first.service.resolve(admin, first.id);
    expect(first.row()).toMatchObject({
      status: 'RESOLVED',
      resolved_at: NOW.toISOString(),
    });

    const second = await opened();
    await second.service.acknowledge(head, second.id);
    await second.service.resolve(admin, second.id);
    expect(second.row()).toMatchObject({
      status: 'RESOLVED',
      acknowledged_at: NOW.toISOString(),
      resolved_at: NOW.toISOString(),
    });
  });

  it('does not move a resolved escalation again', async () => {
    const { service, id } = await opened();
    await service.resolve(admin, id);

    await expect(service.acknowledge(admin, id)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.resolve(admin, id)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('reports an escalation that does not exist', async () => {
    const { service } = await opened();

    await expect(service.acknowledge(admin, 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

// HANDOFF row 34: the list is newest first, so when the database cuts a long answer at 1,000 rows it is the OLDEST escalations
// that go, and an old one nobody has answered is exactly the one that must still be shown.
describe('EscalationsService.findAll - more than the 1,000 rows the database answers at once', () => {
  it('still lists the oldest escalation, which is still open', async () => {
    const { db, service } = build();
    const raise = (createdAt: string) => {
      const event = db.seed('events', { employee_id: 'emp-ana', compliance_record_id: 'rec-ana', event_type: 'WARNING', event_subtype: 'MANUAL_REMINDER', severity: 1, message: 'm' });
      return db.seed('escalations', { event_id: event.id, employee_id: 'emp-ana', escalated_to_id: 'emp-admin', created_at: createdAt });
    };
    const oldest = raise('2025-01-01T00:00:00.000Z');
    for (let i = 0; i < 1_100; i++) raise('2026-06-15T00:00:00.000Z');

    const list = await service.findAll(admin);

    expect(list).toHaveLength(1_101);
    expect(list[list.length - 1].id).toBe(oldest.id);
  });
});
