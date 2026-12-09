import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuditService } from '../audit/audit.service';
import type { EmailChannel } from '../notifications/channels/email.channel';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { AuthService } from './auth.service';

/**
 * The sign-in code and the sign-up code count a try BEFORE the code is checked (HANDOFF row 87a). They used to check the code and
 * count a wrong one afterwards, so a burst of guesses sent at the same moment each read "no tries so far" and each was checked.
 * The forgotten-password code already did it this way (password-reset.spec.ts); these are the same guarantees for the other two.
 * Runs the real service over the in-memory database, which answers every request of a burst from the same starting row.
 */
const SECRET = 'test-secret-for-the-code-tries';
const SESSION_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhdXRoLTEifQ.c2lnbmF0dXJl';
const SIGN_IN_BAD = 'Invalid or expired code.';
const SIGN_UP_BAD = 'That code is not right, or it has expired. Check it, or ask for a new one.';
const CONTEXT = { ipAddress: null, userAgent: null };

function build(person: Record<string, unknown>) {
  const db = new InMemoryDatabase();
  db.seed('employees', { id: 'emp-1', employee_id: 'VMMC-25-0007', full_name: 'Nina Cruz', email: 'nina@vmmc.test', ...person });
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const signInWithPassword = jest.fn().mockResolvedValue({ data: { session: { access_token: SESSION_TOKEN, expires_at: expiresAt } }, error: null });
  const supabase = { getClient: () => db.client, signInWithPassword } as unknown as SupabaseService;
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const send = jest.fn().mockResolvedValue({ status: 'SENT', providerRef: null, retryCount: 0 });
  const config = { getOrThrow: () => SECRET, get: () => undefined } as unknown as ConfigService;
  const service = new AuthService(supabase, config, new JwtService({}), audit as unknown as AuditService, { send } as unknown as EmailChannel);
  jest.spyOn(service as unknown as { recordDeviceLogin: () => Promise<void> }, 'recordDeviceLogin').mockResolvedValue(undefined);

  const code = () => /\b(\d{6})\b/.exec(String(send.mock.calls.at(-1)?.[2] ?? ''))?.[1] ?? '';
  const wrong = () => (code() === '000000' ? '111111' : '000000');
  /** From now on an update of this table that ends in `.select()` (the claim of a try) comes back with a database error. */
  const breakClaim = (table: string) => {
    const real = db.client.from.bind(db.client);
    jest.spyOn(db.client, 'from').mockImplementation(((name: string) => {
      const query = real(name);
      if (name === table) {
        const failing: Record<string, unknown> = {};
        failing.eq = () => failing;
        failing.select = () => Promise.resolve({ data: null, error: { message: 'boom' } });
        Object.assign(query, { update: () => failing });
      }
      return query;
    }) as typeof db.client.from);
  };
  return { db, service, audit, send, code, wrong, breakClaim };
}

/** A person with an account: sign-in codes are theirs to ask for. */
const signInSide = () => {
  const b = build({ auth_user_id: 'auth-1', role: 'STAFF', employment_status: 'ACTIVE' });
  const start = () => b.service.login('VMMC-25-0007', 'a-password', 'staff', CONTEXT);
  const finish = (otp: string) => b.service.verifyLoginOtp('VMMC-25-0007', 'staff', otp, CONTEXT);
  const row = () => b.db.all('login_otps')[0];
  return { ...b, start, finish, row };
};

/** A person on the staff list who has not signed up yet: sign-up codes are theirs. */
const signUpSide = () => {
  const b = build({ auth_user_id: null, department_id: 'dept-1', birth_date: '1990-03-20', employment_status: 'ACTIVE' });
  const start = () => b.service.signup('nina@vmmc.test', true);
  const finish = (otp: string) => b.service.verifySignupCode('nina@vmmc.test', otp, 'PERMANENT');
  const row = () => b.db.all('signup_otps')[0];
  return { ...b, start, finish, row };
};

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('the sign-in code - a try is counted before the code is checked', () => {
  it('guesses sent all at once cannot beat the limit: of twenty at the same moment, only one is checked and the right one, last, is refused', async () => {
    const { start, finish, code, wrong, row } = signInSide();
    await start();
    const right = code();
    const guess = wrong();

    const tries = [...Array.from({ length: 19 }, () => guess), right];
    const results = await Promise.allSettled(tries.map((attempt) => finish(attempt)));

    expect(results[19].status).toBe('rejected');
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(0);
    expect(row().consumed_at).toBeNull();
    expect(row().attempt_count).toBe(1); // exactly one request won the right to be checked
  });

  it('the person who was not let through by that burst can still use the right code afterwards', async () => {
    const { start, finish, code, wrong } = signInSide();
    await start();
    const right = code();
    await Promise.allSettled(Array.from({ length: 10 }, () => finish(wrong())));

    await expect(finish(right)).resolves.toMatchObject({ accessToken: SESSION_TOKEN });
  });

  it('a try that lost to another request is refused with the plain message, and is written to the log', async () => {
    const { start, finish, code, wrong, audit } = signInSide();
    await start();
    const right = code();
    const guess = wrong();

    const results = await Promise.allSettled([finish(guess), finish(right)]);

    expect(results[1]).toMatchObject({ status: 'rejected', reason: new BadRequestException(SIGN_IN_BAD) });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'LOGIN_FAILED', after: expect.objectContaining({ reason: 'login_otp_try_lost' }) }));
  });

  it('counts the try of a right code too, then uses the code up', async () => {
    const { start, finish, code, row } = signInSide();
    await start();

    await finish(code());

    expect(row().attempt_count).toBe(1);
    expect(row().consumed_at).not.toBeNull();
  });

  it('the right code still works on the fifth try, and is refused after five wrong ones', async () => {
    const fifth = signInSide();
    await fifth.start();
    const right = fifth.code();
    for (let i = 0; i < 4; i++) await expect(fifth.finish(fifth.wrong())).rejects.toThrow(/Incorrect code/);
    await expect(fifth.finish(right)).resolves.toMatchObject({ accessToken: SESSION_TOKEN });

    const locked = signInSide();
    await locked.start();
    const lockedRight = locked.code();
    for (let i = 0; i < 5; i++) await expect(locked.finish(locked.wrong())).rejects.toThrow(/Incorrect code/);
    await expect(locked.finish(lockedRight)).rejects.toThrow('Too many incorrect attempts');
  });

  it('says the service is unavailable, and checks nothing, when the try cannot be recorded', async () => {
    const { start, finish, code, breakClaim, row } = signInSide();
    await start();
    const right = code();
    breakClaim('login_otps');

    await expect(finish(right)).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(row().attempt_count).toBe(0);
    expect(row().consumed_at).toBeNull();
  });
});

describe('the sign-up code - a try is counted before the code is checked', () => {
  it('guesses sent all at once cannot beat the limit: of twenty at the same moment, only one is checked and the right one, last, is refused', async () => {
    const { start, finish, code, wrong, row } = signUpSide();
    await start();
    const right = code();
    const guess = wrong();

    const tries = [...Array.from({ length: 19 }, () => guess), right];
    const results = await Promise.allSettled(tries.map((attempt) => finish(attempt)));

    expect(results[19]).toMatchObject({ status: 'rejected', reason: new BadRequestException(SIGN_UP_BAD) });
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(0);
    expect(row().consumed_at).toBeNull();
    expect(row().attempt_count).toBe(1);
  });

  it('the person who was not let through by that burst can still use the right code afterwards', async () => {
    const { start, finish, code, wrong } = signUpSide();
    await start();
    const right = code();
    await Promise.allSettled(Array.from({ length: 10 }, () => finish(wrong())));

    await expect(finish(right)).resolves.toHaveProperty('signupToken');
  });

  it('counts the try of a right code too, then uses the code up', async () => {
    const { start, finish, code, row } = signUpSide();
    await start();

    await finish(code());

    expect(row().attempt_count).toBe(1);
    expect(row().consumed_at).not.toBeNull();
  });

  it('the right code still works on the fifth try, and is refused after five wrong ones', async () => {
    const fifth = signUpSide();
    await fifth.start();
    const right = fifth.code();
    for (let i = 0; i < 4; i++) await expect(fifth.finish(fifth.wrong())).rejects.toThrow(SIGN_UP_BAD);
    await expect(fifth.finish(right)).resolves.toHaveProperty('signupToken');

    const locked = signUpSide();
    await locked.start();
    const lockedRight = locked.code();
    for (let i = 0; i < 5; i++) await expect(locked.finish(locked.wrong())).rejects.toThrow(SIGN_UP_BAD);
    await expect(locked.finish(lockedRight)).rejects.toThrow(SIGN_UP_BAD);
  });

  it('says the service is unavailable, and checks nothing, when the try cannot be recorded', async () => {
    const { start, finish, code, breakClaim, row } = signUpSide();
    await start();
    const right = code();
    breakClaim('signup_otps');

    await expect(finish(right)).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(row().attempt_count).toBe(0);
    expect(row().consumed_at).toBeNull();
  });
});
