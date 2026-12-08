import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { EmployeeContext } from '../auth/types/role';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import type { EmailChannel } from '../notifications/channels/email.channel';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { SignupRequestsService } from './signup-requests.service';

const ADMIN = { id: 'admin-1' } as EmployeeContext;
const REQUEST = {
  id: 'req-1',
  email: 'liza@example.test',
  full_name: 'Liza Santos',
  department_id: 'd-pul',
  job_title: null,
  birth_date: '1996-05-14',
  date_hired: '2026-11-02',
  phone: '09171234567',
  employment_type: 'COS',
  created_at: '2026-12-08T01:00:00.000Z',
};

function build(requests: Record<string, unknown>[] = [REQUEST]) {
  const db = new InMemoryDatabase();
  db.seed('departments', { id: 'd-pul', name: 'Pulmonary Medicine', code: 'PUL' });
  db.seed('sla_definitions', { id: 'sla-ape', name: 'Annual Physical Exam', tracking_type: 'APE' });
  db.seed('employees', { id: 'emp-1', employee_id: 'VMMC-26-0004', full_name: 'Nina Cruz', email: 'Nina@VMMC.test', department_id: 'd-pul', birth_date: '1990-03-20' });
  requests.forEach((r) => db.seed('signup_requests', { ...r }));
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;
  const send = jest.fn().mockResolvedValue({ status: 'SENT', providerRef: null, retryCount: 0 });
  const config = { get: (key: string) => (key === 'APP_URL' ? 'https://example.test/' : undefined) } as unknown as ConfigService;
  const records = new ComplianceRecordService(supabase);
  const service = new SignupRequestsService(supabase, records, { send } as unknown as EmailChannel, config);

  const mail = () => send.mock.calls.map(([to, subject, text]) => ({ to: to as string, subject: subject as string, text: text as string }));
  const request = (id = 'req-1') => db.all('signup_requests').find((r) => r.id === id)!;
  const added = () => db.all('employees').filter((e) => e.id !== 'emp-1');
  return { db, service, records, send, mail, request, added };
}

beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-12-09T02:00:00Z'),
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'],
  });
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the list of waiting requests', () => {
  it('shows what was sent, with the next free Employee ID of each kind', async () => {
    const { service } = build();

    await expect(service.findPending()).resolves.toEqual([
      {
        id: 'req-1',
        email: 'liza@example.test',
        fullName: 'Liza Santos',
        department: 'Pulmonary Medicine',
        jobTitle: null,
        birthDate: '1996-05-14',
        dateHired: '2026-11-02',
        mobileNumber: '09171234567',
        employmentType: 'COS',
        createdAt: '2026-12-08T01:00:00.000Z',
        suggestedIds: { PERMANENT: 'VMMC-26-0005', COS: 'VMMC-COS-26-0001' },
        alreadyOnList: null,
      },
    ]);
  });

  it('leaves out decided ones and puts the oldest first', async () => {
    const { service } = build([
      { ...REQUEST, id: 'req-2', email: 'b@example.test', created_at: '2026-12-08T05:00:00.000Z' },
      REQUEST,
      { ...REQUEST, id: 'req-3', email: 'c@example.test', status: 'REJECTED' },
    ]);

    expect((await service.findPending()).map((r) => r.id)).toEqual(['req-1', 'req-2']);
  });

  it('says when the address has since joined the staff list', async () => {
    const { service } = build([{ ...REQUEST, email: 'nina@vmmc.test' }]);

    expect((await service.findPending())[0].alreadyOnList).toBe('Nina Cruz (VMMC-26-0004)');
  });
});

describe('accepting a request', () => {
  it('adds the person as staff, with an exam record, and emails them how to finish', async () => {
    const { service, added, request, mail, db } = build();

    await expect(service.approve(ADMIN, 'req-1', { employeeId: ' vmmc-cos-26-0001 ', employmentType: 'COS' })).resolves.toEqual({
      employeeId: 'VMMC-COS-26-0001',
    });

    const [person] = added();
    expect(person).toMatchObject({
      employee_id: 'VMMC-COS-26-0001',
      full_name: 'Liza Santos',
      email: 'liza@example.test',
      department_id: 'd-pul',
      job_title: 'Pulmonary Medicine Staff',
      birth_date: '1996-05-14',
      date_hired: '2026-11-02',
      phone: '09171234567',
      role: 'STAFF',
    });
    expect(person.auth_user_id).toBeUndefined();
    expect(request()).toMatchObject({ status: 'APPROVED', reviewed_by: 'admin-1', employee_id: person.id });
    expect(db.all('compliance_records').some((r) => r.employee_id === person.id)).toBe(true);
    expect(mail()).toHaveLength(1);
    expect(mail()[0].to).toBe('liza@example.test');
    expect(mail()[0].text).toContain('VMMC-COS-26-0001');
    expect(mail()[0].text).toContain('https://example.test/signup');
  });

  it('keeps the job title they gave', async () => {
    const { service, added } = build([{ ...REQUEST, job_title: 'Staff Nurse' }]);

    await service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-26-0005', employmentType: 'PERMANENT' });

    expect(added()[0].job_title).toBe('Staff Nurse');
  });

  it('refuses an Employee ID of the wrong shape, or one that is taken', async () => {
    const { service, added, request, send } = build();

    await expect(service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-26-0005', employmentType: 'COS' })).rejects.toThrow('COS employee ID must match VMMC-COS-YY-NNNN.');
    await expect(service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-26-0004', employmentType: 'PERMANENT' })).rejects.toThrow(
      'VMMC-26-0004 already belongs to Nina Cruz. Give a different Employee ID.',
    );

    expect(added()).toHaveLength(0);
    expect(request().status).toBe('PENDING');
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses when the address has since joined the staff list', async () => {
    const { service, added, request } = build([{ ...REQUEST, email: 'nina@vmmc.test' }]);

    await expect(service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-26-0005', employmentType: 'PERMANENT' })).rejects.toThrow(
      'This email is already on the staff list as Nina Cruz (VMMC-26-0004). Reject this request: they can create their account with it.',
    );

    expect(added()).toHaveLength(0);
    expect(request().status).toBe('PENDING');
  });

  it('can be done once', async () => {
    const { service, added } = build();
    await service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-COS-26-0001', employmentType: 'COS' });

    await expect(service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-COS-26-0002', employmentType: 'COS' })).rejects.toThrow('This request has already been accepted.');
    await expect(service.reject(ADMIN, 'req-1', {})).rejects.toThrow('This request has already been accepted.');

    expect(added()).toHaveLength(1);
  });

  it('adds only one person when two administrators accept at the same moment', async () => {
    const { service, added, request, mail } = build();

    const results = await Promise.allSettled([
      service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-COS-26-0001', employmentType: 'COS' }),
      service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-COS-26-0002', employmentType: 'COS' }),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as Error).message).toBe('This request has just been decided by someone else.');
    expect(added()).toHaveLength(1);
    // The second click must not put an accepted request back in the waiting list.
    expect(request().status).toBe('APPROVED');
    expect(mail()).toHaveLength(1);
  });

  it('leaves the request waiting when the person cannot be added', async () => {
    const { service, db, request, send } = build();
    const from = db.client.from;
    jest.spyOn(db.client, 'from').mockImplementation((table: string) => {
      const query = from(table);
      if (table === 'employees') jest.spyOn(query, 'insert').mockReturnValue({ select: () => ({ single: async () => ({ data: null, error: { code: '08006', message: 'offline' } }) }) } as never);
      return query;
    });

    await expect(service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-COS-26-0001', employmentType: 'COS' })).rejects.toThrow(
      'The person could not be added. The request is still waiting; please try again.',
    );

    expect(request()).toMatchObject({ status: 'PENDING', reviewed_by: null });
    expect(send).not.toHaveBeenCalled();
  });

  it('still counts as accepted when the exam record could not be made (the daily check makes it)', async () => {
    const { service, records, request, mail } = build();
    jest.spyOn(records, 'ensureCurrentCycleRecords').mockRejectedValue(new Error('offline'));

    await expect(service.approve(ADMIN, 'req-1', { employeeId: 'VMMC-COS-26-0001', employmentType: 'COS' })).resolves.toEqual({ employeeId: 'VMMC-COS-26-0001' });

    expect(request().status).toBe('APPROVED');
    expect(mail()).toHaveLength(1);
  });

  it('says a request that does not exist is not found', async () => {
    const { service } = build();

    await expect(service.approve(ADMIN, 'req-9', { employeeId: 'VMMC-26-0005', employmentType: 'PERMANENT' })).rejects.toThrow('Sign-up request not found.');
  });
});

describe('rejecting a request', () => {
  it('adds nobody, keeps no birth date, hire date or number, and emails the reason', async () => {
    const { service, added, request, mail } = build();

    await expect(service.reject(ADMIN, 'req-1', { reason: '  We have no record   of you. ' })).resolves.toEqual({ ok: true });

    expect(added()).toHaveLength(0);
    expect(request()).toMatchObject({
      status: 'REJECTED',
      reviewed_by: 'admin-1',
      review_notes: 'We have no record of you.',
      birth_date: null,
      date_hired: null,
      phone: null,
      job_title: null,
      full_name: 'Liza Santos',
      email: 'liza@example.test',
    });
    expect(mail()).toHaveLength(1);
    expect(mail()[0].text).toContain('Reason: We have no record of you.');
  });

  it('needs no reason', async () => {
    const { service, request, mail } = build();

    await service.reject(ADMIN, 'req-1', {});

    expect(request().review_notes).toBeNull();
    expect(mail()[0].text).not.toContain('Reason:');
  });
});
