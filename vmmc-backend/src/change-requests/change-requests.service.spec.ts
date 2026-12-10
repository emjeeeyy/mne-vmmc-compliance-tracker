import { BadRequestException, Logger } from '@nestjs/common';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { EventClassifierService } from '../monitoring/event-classifier.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ChainResult, createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { ChangeRequestsService, describeDecision } from './change-requests.service';

const ADMIN = { id: 'admin-1', role: 'ADMIN', departmentId: 'hr' } as never;
const STAFF = { id: 'staff-1', role: 'STAFF', departmentId: 'd1' } as never;

const ok = (data: unknown): ChainResult => ({ data, error: null });

const requestRow = (over: Record<string, unknown> = {}) => ({
  id: 'req-1',
  employee_id: 'staff-1',
  field_name: 'employment_status',
  current_value: 'ACTIVE',
  requested_value: 'INACTIVE',
  reason: 'Resigned',
  status: 'PENDING',
  reviewed_by: null,
  reviewed_at: null,
  review_notes: null,
  created_at: '2026-12-01T00:00:00Z',
  ...over,
});

function build(
  chain: ChainResult[],
  classifyImpl: () => Promise<boolean> = () => Promise.resolve(true),
  refreshImpl: () => Promise<boolean> = () => Promise.resolve(true),
) {
  const { client, calls } = createSupabaseClientMock(chain);
  const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
  const classifyChangeRequestDecided = jest.fn(classifyImpl);
  const eventClassifier = { classifyChangeRequestDecided } as unknown as EventClassifierService;
  const refreshCycleDates = jest.fn(refreshImpl);
  const complianceRecordService = { refreshCycleDates } as unknown as ComplianceRecordService;
  return {
    service: new ChangeRequestsService(supabaseService, eventClassifier, complianceRecordService),
    client,
    calls,
    classifyChangeRequestDecided,
    refreshCycleDates,
  };
}

/** The `.insert` / `.update` spy of the Nth `.from()` call, for checking what was written. */
const writeSpy = (client: { from: unknown }, callIndex: number, method: 'insert' | 'update') =>
  ((client.from as jest.Mock).mock.results[callIndex].value as Record<string, jest.Mock>)[method];

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('ChangeRequestsService.create - employment status is a fixed list', () => {
  // Found in the 3 Dec 2026 review: the Account Settings window offered a plain text box, and approval wrote whatever was
  // typed. Every report filters on exactly ACTIVE, so an approved "On leave" made the person vanish from all of them while
  // the nightly scan went on texting and escalating them.
  it('stores an allowed status in its canonical form, however it was typed', async () => {
    const { service, client } = build([ok({ employment_status: 'ACTIVE' }), ok(requestRow())]);

    await service.create(STAFF, { fieldName: 'employment_status', requestedValue: ' inactive ', reason: 'Resigned' });

    expect(writeSpy(client, 1, 'insert')).toHaveBeenCalledWith(expect.objectContaining({ requested_value: 'INACTIVE', field_name: 'employment_status' }));
  });

  it('refuses free text and any other status, and writes nothing', async () => {
    for (const value of ['On Leave', 'resigned', 'in active', '   ']) {
      const { service, calls } = build([]);
      await expect(service.create(STAFF, { fieldName: 'employment_status', requestedValue: value, reason: 'x' })).rejects.toThrow(
        new BadRequestException('Employment status must be Active or Inactive.'),
      );
      expect(calls).toEqual([]);
    }
  });

  it('leaves the other fields exactly as typed', async () => {
    const { service, client } = build([ok({ job_title: 'Nurse I' }), ok(requestRow({ field_name: 'job_title', requested_value: 'Nurse II' }))]);

    await service.create(STAFF, { fieldName: 'job_title', requestedValue: 'Nurse II', reason: 'Promoted' });

    expect(writeSpy(client, 1, 'insert')).toHaveBeenCalledWith(expect.objectContaining({ requested_value: 'Nurse II' }));
  });
});

describe('ChangeRequestsService.create - an administrator reviews requests and cannot make one for themselves', () => {
  // An administrator approves every request, so one they made for their own record could be approved by them alone: they could
  // change their own job title or employment status with nobody else looking. They have no way to ask; their own record is
  // changed through the staff-management work, not through this queue.
  it.each([
    ['department_code', 'PUL'],
    ['job_title', 'Chief of Staff'],
    ['employment_status', 'INACTIVE'],
    ['birth_date', '1990-01-01'],
  ])('refuses a %s request from an administrator, and writes nothing', async (fieldName, requestedValue) => {
    const { service, calls } = build([]);

    await expect(service.create(ADMIN, { fieldName, requestedValue, reason: 'x' } as never)).rejects.toThrow(
      new BadRequestException('Administrators review change requests; they cannot ask for one on their own record.'),
    );
    expect(calls).toEqual([]);
  });
});

describe('ChangeRequestsService.approve', () => {
  it('writes the canonical status to the employee, then tells the requester', async () => {
    const { service, client, classifyChangeRequestDecided } = build([
      ok(requestRow({ requested_value: 'inactive' })), // getPendingOrThrow (an old request typed in lower case)
      ok(null), // the employees update
      ok(requestRow({ status: 'APPROVED', requested_value: 'inactive' })), // the request update
    ]);

    await service.approve(ADMIN, 'req-1');

    expect(writeSpy(client, 1, 'update')).toHaveBeenCalledWith(expect.objectContaining({ employment_status: 'INACTIVE' }));
    expect(classifyChangeRequestDecided).toHaveBeenCalledWith('req-1', 'staff-1', 'APPROVED', 'Your request to change your employment status to "Inactive" was approved.');
  });

  it('refuses to approve an old free-text status, leaves the employee and the request untouched, and tells nobody', async () => {
    const { service, calls, classifyChangeRequestDecided } = build([ok(requestRow({ requested_value: 'On leave' }))]);

    await expect(service.approve(ADMIN, 'req-1')).rejects.toThrow(/not a valid employment status/);

    expect(calls).toEqual(['change_requests']); // no employees update, no status update
    expect(classifyChangeRequestDecided).not.toHaveBeenCalled();
  });

  it('a failure to notify is logged and never turns a saved approval into an error', async () => {
    const { service } = build(
      [ok(requestRow()), ok(null), ok(requestRow({ status: 'APPROVED' }))],
      () => Promise.reject(new Error('dispatch failed')),
    );

    await expect(service.approve(ADMIN, 'req-1')).resolves.toMatchObject({ status: 'APPROVED' });
  });
});

describe('ChangeRequestsService.approve - a new birth date moves the exam dates', () => {
  // Found in the 5 Dec 2026 paper check: approval updated only the employee row, so the person's window and deadline for the
  // year stayed on the old birth month (the three dates are written once, at record creation).
  const birthDateRequest = (over: Record<string, unknown> = {}) => requestRow({ field_name: 'birth_date', current_value: '1990-03-15', requested_value: '1990-12-20', ...over });

  it('refreshes this person\'s exam dates after saving the birth date, and says so in the notice', async () => {
    const { service, calls, refreshCycleDates, classifyChangeRequestDecided } = build([
      ok(birthDateRequest()),
      ok(null), // the employees update
      ok(birthDateRequest({ status: 'APPROVED' })),
    ]);

    await service.approve(ADMIN, 'req-1');

    expect(calls).toEqual(['change_requests', 'employees', 'change_requests']);
    expect(refreshCycleDates).toHaveBeenCalledWith('staff-1');
    expect(classifyChangeRequestDecided).toHaveBeenCalledWith(
      'req-1',
      'staff-1',
      'APPROVED',
      'Your request to change your birth date to "1990-12-20" was approved. Your exam window and deadline now follow the new date.',
    );
  });

  it('does not touch the exam dates for any other field', async () => {
    const { service, refreshCycleDates } = build([ok(requestRow({ field_name: 'job_title', requested_value: 'Nurse II' })), ok(null), ok(requestRow({ status: 'APPROVED' }))]);

    await service.approve(ADMIN, 'req-1');

    expect(refreshCycleDates).not.toHaveBeenCalled();
  });

  it('if the dates cannot be refreshed the request stays pending, nobody is told it was approved, and the admin is told to retry', async () => {
    const { service, calls, classifyChangeRequestDecided } = build(
      [ok(birthDateRequest()), ok(null)],
      undefined,
      () => Promise.reject(new Error('db down')),
    );

    await expect(service.approve(ADMIN, 'req-1')).rejects.toThrow(/could not be refreshed\. Please press Approve again/);

    expect(calls).toEqual(['change_requests', 'employees']); // the request was never marked approved
    expect(classifyChangeRequestDecided).not.toHaveBeenCalled();
  });
});

describe('ChangeRequestsService.reject', () => {
  // Found in the 3 Dec 2026 review: approving or rejecting a request notified nobody, so the person found out only by opening
  // Account Settings.
  it('tells the requester it was not approved, with the reviewer\'s reason', async () => {
    const { service, classifyChangeRequestDecided } = build([
      ok(requestRow({ field_name: 'job_title', requested_value: 'Head Nurse' })),
      ok(requestRow({ field_name: 'job_title', requested_value: 'Head Nurse', status: 'REJECTED' })),
    ]);

    await service.reject(ADMIN, 'req-1', { reviewNotes: 'Needs HR paperwork first' });

    expect(classifyChangeRequestDecided).toHaveBeenCalledWith(
      'req-1',
      'staff-1',
      'REJECTED',
      'Your request to change your job title to "Head Nurse" was not approved. Reason: Needs HR paperwork first',
    );
  });

  it('a failure to notify never fails the rejection', async () => {
    const { service } = build([ok(requestRow()), ok(requestRow({ status: 'REJECTED' }))], () => Promise.reject(new Error('dispatch failed')));

    await expect(service.reject(ADMIN, 'req-1', {})).resolves.toMatchObject({ status: 'REJECTED' });
  });
});

describe('describeDecision - what the requester reads', () => {
  it('approved', () => {
    expect(describeDecision('department_code', 'NEP', 'APPROVED')).toBe('Your request to change your department to "NEP" was approved.');
    expect(describeDecision('birth_date', '1990-06-15', 'APPROVED')).toBe(
      'Your request to change your birth date to "1990-06-15" was approved. Your exam window and deadline now follow the new date.',
    );
    expect(describeDecision('birth_date', '1990-06-15', 'REJECTED')).toBe('Your request to change your birth date to "1990-06-15" was not approved.');
  });

  it('rejected, with and without a reason (blank notes are ignored)', () => {
    expect(describeDecision('job_title', 'Head Nurse', 'REJECTED')).toBe('Your request to change your job title to "Head Nurse" was not approved.');
    expect(describeDecision('job_title', 'Head Nurse', 'REJECTED', '   ')).toBe('Your request to change your job title to "Head Nurse" was not approved.');
    expect(describeDecision('job_title', 'Head Nurse', 'REJECTED', 'No proof')).toBe('Your request to change your job title to "Head Nurse" was not approved. Reason: No proof');
  });

  it('shows an employment status by its label, not the stored code', () => {
    expect(describeDecision('employment_status', 'INACTIVE', 'APPROVED')).toContain('"Inactive"');
  });
});
