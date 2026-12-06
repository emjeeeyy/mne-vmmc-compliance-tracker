import { Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { ChainResult, createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { AuditService } from './audit.service';

const ok: ChainResult = { data: null, error: null };
const down: ChainResult = { data: null, error: { message: 'database unavailable' } };

function build(chain: ChainResult[]) {
  const mock = createSupabaseClientMock(chain);
  const service = new AuditService({ getClient: jest.fn(() => mock.client) } as unknown as SupabaseService);
  return { service, ...mock };
}

/** Runs log() to completion with the retry pauses skipped. */
async function logAndWait(service: AuditService, params: Parameters<AuditService['log']>[0]) {
  const pending = service.log(params);
  await jest.runAllTimersAsync();
  return pending;
}

/** The row passed to `.insert` on the Nth `.from()` call. */
const insertedRow = (client: { from: unknown }, callIndex: number) =>
  (((client.from as jest.Mock).mock.results[callIndex].value as { insert: jest.Mock }).insert.mock.calls[0][0]) as Record<string, unknown>;

describe('AuditService.log', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('writes the entry once when the database answers', async () => {
    const { service, calls } = build([ok]);
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await logAndWait(service, { actorId: 'employee-1', action: 'ACCESS' });

    expect(calls).toEqual(['audit_logs']);
    expect(logError).not.toHaveBeenCalled();
  });

  // Found in the 3 Dec 2026 review: one failed insert was logged and forgotten, so a blip lost the record of who did what.
  it('tries again after a failure and stops as soon as one try works', async () => {
    const { service, calls } = build([down, ok]);
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await logAndWait(service, { actorId: 'employee-1', action: 'ACCESS' });

    expect(calls).toEqual(['audit_logs', 'audit_logs']);
    expect(logError).not.toHaveBeenCalled();
  });

  it('retries when the call itself throws (a dropped connection), not only when it returns an error', async () => {
    const mock = createSupabaseClientMock([ok]);
    const getClient = jest
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('socket hang up');
      })
      .mockImplementation(() => mock.client);
    const service = new AuditService({ getClient } as unknown as SupabaseService);
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await logAndWait(service, { actorId: 'employee-1', action: 'ACCESS' });

    expect(getClient).toHaveBeenCalledTimes(2);
    expect(mock.calls).toEqual(['audit_logs']);
    expect(logError).not.toHaveBeenCalled();
  });

  it('sends the same id with every attempt, so a retry cannot write the event twice', async () => {
    const { service, client } = build([down, down, ok]);
    jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await logAndWait(service, { actorId: 'employee-1', action: 'ACCESS' });

    const first = insertedRow(client, 0).id;
    expect(first).toEqual(expect.any(String));
    expect(insertedRow(client, 1).id).toBe(first);
    expect(insertedRow(client, 2).id).toBe(first);
  });

  it('counts "that id already exists" as written: the earlier try reached the database and only its answer was lost', async () => {
    const { service, calls } = build([{ data: null, error: { message: 'duplicate key', code: '23505' } }]);
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await logAndWait(service, { actorId: 'employee-1', action: 'ACCESS' });

    expect(calls).toEqual(['audit_logs']);
    expect(logError).not.toHaveBeenCalled();
  });

  it('gives up after three attempts without throwing into the request, and logs who did what so it can be rebuilt', async () => {
    const { service, calls } = build([down, down, down, ok]);
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await expect(
      logAndWait(service, {
        actorId: 'employee-1',
        action: 'DOCUMENT_APPROVED',
        entityType: 'document',
        entityId: 'doc-1',
        ipAddress: '10.0.0.1',
        before: { secret: 'health detail' },
      }),
    ).resolves.toBeUndefined();

    expect(calls).toEqual(['audit_logs', 'audit_logs', 'audit_logs']);
    expect(logError).toHaveBeenCalledTimes(1);
    const line = logError.mock.calls[0][0] as string;
    expect(line).toContain('database unavailable');
    expect(line).toContain('DOCUMENT_APPROVED');
    expect(line).toContain('employee-1');
    expect(line).toContain('doc-1');
    expect(line).not.toContain('health detail');
  });
});
