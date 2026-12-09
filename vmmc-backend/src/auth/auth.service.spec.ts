import { BadRequestException, ForbiddenException, HttpException, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuditService } from '../audit/audit.service';
import { EmailChannel } from '../notifications/channels/email.channel';
import { SupabaseService } from '../supabase/supabase.service';
import { ChainResult, createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { AuthService } from './auth.service';
import { sealPendingToken } from './pending-session-seal';

const CONTEXT = { ipAddress: null, userAgent: null };
const SECRET = 'test-secret-for-sealing';
const BAD_SIGN_IN = 'Invalid Employee ID or password. First time here? Create your account first.';

const EMPLOYEE_ROW = {
  id: 'employee-1',
  auth_user_id: 'auth-1',
  employee_id: 'VMMC-24-0009',
  full_name: 'Test Employee',
  job_title: 'Staff Nurse',
  email: 'contact@vmmc.gov.ph',
  phone: null,
  role: 'STAFF',
  department_id: 'dept-1',
  must_change_password: false,
  two_factor_enabled: true,
  employment_status: 'ACTIVE',
};

const SESSION = { access_token: 'token-1', expires_at: 4_102_444_800 };
const PASSWORD_OK = { data: { session: SESSION }, error: null };
const PASSWORD_BAD = { data: { session: null }, error: { message: 'Invalid login credentials' } };

const ok = (data: unknown): ChainResult => ({ data, error: null });
const fail = (message: string): ChainResult => ({ data: null, error: { message } });

/** `chain` is the queue of database answers, in the order the code under test calls `.from()`. */
function build(chain: ChainResult[], passwordResult: unknown = PASSWORD_OK) {
  const { client, calls } = createSupabaseClientMock(chain);
  const signInWithPassword = jest.fn().mockResolvedValue(passwordResult);
  const supabaseService = { getClient: jest.fn(() => client), signInWithPassword } as unknown as SupabaseService;
  const auditService = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const emailChannel = { send: jest.fn().mockResolvedValue({ status: 'SENT', providerRef: null, retryCount: 0 }) } as unknown as EmailChannel;
  const service = new AuthService(supabaseService, { getOrThrow: () => SECRET } as unknown as ConfigService, {} as JwtService, auditService, emailChannel);
  return { service, client, calls, signInWithPassword, auditService, emailChannel };
}

/** The `.insert` / `.update` spy of the Nth `.from()` call, for checking what was written. */
function writeSpy(client: { from: unknown }, callIndex: number, method: 'insert' | 'update') {
  const from = client.from as jest.Mock;
  return (from.mock.results[callIndex].value as Record<string, jest.Mock>)[method];
}

const minutesFromNow = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const secondsAgo = (s: number) => new Date(Date.now() - s * 1000).toISOString();

beforeEach(() => {
  // The service logs database failures; the tests that provoke them should not print them.
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('AuthService sign-in address', () => {
  // Real bug (confirmed live, 3 Dec 2026): login signed in with employees.email, so after an email edit the right password
  // matched no Auth account and the person was locked out. SupabaseService.signInWithPassword now handles it; these tests
  // check the three sign-in call sites really go through it, with the contact address and the account link.
  it('login signs in through the shared helper, with the contact address and the Auth account id', async () => {
    const { service, signInWithPassword } = build([ok(EMPLOYEE_ROW)], PASSWORD_BAD);

    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).rejects.toBeInstanceOf(UnauthorizedException);

    expect(signInWithPassword).toHaveBeenCalledWith('auth-1', 'contact@vmmc.gov.ph', 'pw');
  });

  it('login still reports an unknown employee ID without signing in', async () => {
    const { service, signInWithPassword } = build([ok(null)]);

    await expect(service.login('VMMC-24-9999', 'pw', 'staff', CONTEXT)).rejects.toBeInstanceOf(UnauthorizedException);

    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it('the first-login password change checks the current password through the same helper', async () => {
    const { service, signInWithPassword, auditService } = build([ok({ ...EMPLOYEE_ROW, must_change_password: true })], PASSWORD_BAD);

    await expect(service.completeFirstLoginPasswordChange('VMMC-24-0009', 'password123', 'a-new-password')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(signInWithPassword).toHaveBeenCalledWith('auth-1', 'contact@vmmc.gov.ph', 'password123');
    expect(auditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'PASSWORD_CHANGE_FAILED' }));
  });
});

describe('AuthService and people who are not active', () => {
  // Found in the 3 Dec 2026 review: employment_status was free text, every report filtered on ACTIVE, but sign-in did not ask,
  // so someone set to "Inactive" disappeared from the reports and could still sign in (and kept being reminded).
  const INACTIVE_ROW = { ...EMPLOYEE_ROW, employment_status: 'INACTIVE' };

  it('login refuses a right password for an inactive account, sends no code and audits it', async () => {
    const { service, calls, emailChannel, auditService } = build([ok(INACTIVE_ROW)]);

    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).rejects.toThrow(new ForbiddenException('This account is not active. Please contact the administrator.'));

    expect(calls).toEqual(['employees']); // no login_otps lookup or insert
    expect(emailChannel.send).not.toHaveBeenCalled();
    expect(auditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'LOGIN_FAILED', after: expect.objectContaining({ reason: 'account_inactive' }) }));
  });

  it('login does not reveal that an account is inactive to someone with the wrong password', async () => {
    const { service } = build([ok(INACTIVE_ROW)], PASSWORD_BAD);

    await expect(service.login('VMMC-24-0009', 'wrong', 'staff', CONTEXT)).rejects.toThrow(new UnauthorizedException(BAD_SIGN_IN));
  });

  it('a status other than exactly ACTIVE (old free text, a missing value) is treated as not active', async () => {
    for (const status of ['On Leave', 'active', '', undefined]) {
      const { service } = build([ok({ ...EMPLOYEE_ROW, employment_status: status })]);
      await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('the code step refuses a person who was made inactive after the password step, and does not use the code up', async () => {
    const { service, calls, client } = build([
      ok(INACTIVE_ROW),
      ok({ id: 'otp-1', otp_hash: bcrypt.hashSync('654321', 4), expires_at: minutesFromNow(8), consumed_at: null, attempt_count: 0, access_token: sealPendingToken('token-1', SECRET, 'employee-1'), token_expires_at: SESSION.expires_at }),
      ok([{ id: 'otp-1' }]), // the try is counted before the code is checked
    ]);

    await expect(service.verifyLoginOtp('VMMC-24-0009', 'staff', '654321', CONTEXT)).rejects.toBeInstanceOf(ForbiddenException);

    expect(calls).toEqual(['employees', 'login_otps', 'login_otps']); // the read and the try; no consumed_at update, so no session was issued
    expect(writeSpy(client, 2, 'update')).toHaveBeenCalledWith({ attempt_count: 1 });
  });

  it('an active account signs in as before (the existing code-issuing tests above run on an ACTIVE row)', async () => {
    const { service } = build([ok(EMPLOYEE_ROW), ok(null), ok([]), ok(null)]);
    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).resolves.toMatchObject({ mfaRequired: true });
  });
});

describe('AuthService when the database cannot be reached', () => {
  // Found 4 Dec 2026 on a flaky connection: a failed lookup came back as "Invalid Employee ID or password" / "Invalid or
  // expired code", so people kept retyping something that was right.
  it('login says the service is unavailable, not that the ID or password is wrong, and never tries the password', async () => {
    const { service, signInWithPassword } = build([fail('TypeError: fetch failed')]);

    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it('the code check says the service is unavailable, and does not count it as a wrong try', async () => {
    const { service, calls } = build([ok(EMPLOYEE_ROW), fail('TypeError: fetch failed')]);

    await expect(service.verifyLoginOtp('VMMC-24-0009', 'staff', '123456', CONTEXT)).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(calls).toEqual(['employees', 'login_otps']); // no attempt_count update
  });
});

describe('AuthService two-factor sign-in is required for every account', () => {
  // Team decision, 6 December 2026 (paper NFR-1 and FR-1.1): the old per-person switch (employees.two_factor_enabled) is no
  // longer read. Before, a person who had switched it off got a session from the password alone.
  it.each([false, null, undefined, true])('a correct password only asks for the emailed code, never opens a session (stored switch: %s)', async (stored) => {
    const { service, calls, emailChannel, auditService } = build([ok({ ...EMPLOYEE_ROW, two_factor_enabled: stored }), ok(null), ok([]), ok(null)]);

    const result = await service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT);

    expect(result).toEqual({ mfaRequired: true, employeeId: 'VMMC-24-0009', portal: 'staff' });
    expect(result).not.toHaveProperty('accessToken');
    expect(calls).toEqual(['employees', 'login_otps', 'login_otps', 'login_otps']); // old rows cleared, recent ones read, the code stored
    expect(emailChannel.send).toHaveBeenCalledTimes(1);
    expect(emailChannel.send).toHaveBeenCalledWith('contact@vmmc.gov.ph', expect.any(String), expect.any(String), expect.any(String));
    expect(auditService.log).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'LOGIN' })); // no sign-in is recorded until the code is entered
  });

  it('the admin portal asks for the code too', async () => {
    const { service } = build([ok({ ...EMPLOYEE_ROW, role: 'ADMIN', two_factor_enabled: false }), ok(null), ok([]), ok(null)]);
    await expect(service.login('VMMC-24-0009', 'pw', 'admin', CONTEXT)).resolves.toEqual({ mfaRequired: true, employeeId: 'VMMC-24-0009', portal: 'admin' });
  });
});

describe('AuthService issuing a sign-in code', () => {
  // Real bug (4 Dec 2026): the browser repeated a slow login by itself, and every copy created and emailed its own code.
  const recentRow = (over: Record<string, unknown> = {}) => ({
    created_at: secondsAgo(10),
    expires_at: minutesFromNow(9),
    consumed_at: null,
    attempt_count: 0,
    ...over,
  });

  it('creates and emails one code when none was issued recently', async () => {
    const { service, client, calls, emailChannel } = build([ok(EMPLOYEE_ROW), ok(null), ok([]), ok(null)]);

    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).resolves.toMatchObject({ mfaRequired: true });

    expect(calls).toEqual(['employees', 'login_otps', 'login_otps', 'login_otps']);
    // The session is stored sealed, never as the plain token (pending-session-seal.spec.ts).
    expect(writeSpy(client, 3, 'insert')).toHaveBeenCalledWith(expect.objectContaining({ employee_id: 'employee-1', access_token: expect.stringMatching(/^v1:/) }));
    expect(writeSpy(client, 3, 'insert')).not.toHaveBeenCalledWith(expect.objectContaining({ access_token: 'token-1' }));
    expect(emailChannel.send).toHaveBeenCalledTimes(1);
    expect(emailChannel.send).toHaveBeenCalledWith('contact@vmmc.gov.ph', expect.any(String), expect.any(String), expect.any(String));
  });

  it('a repeat of the same login (a code issued 10 seconds ago) creates and emails no second code', async () => {
    const { service, calls, emailChannel } = build([ok(EMPLOYEE_ROW), ok(null), ok([recentRow()])]);

    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).resolves.toMatchObject({ mfaRequired: true });

    expect(calls).toEqual(['employees', 'login_otps', 'login_otps']); // old rows cleared and recent ones read, no insert
    expect(emailChannel.send).not.toHaveBeenCalled();
  });

  it('holds an account back after five unused codes in 15 minutes, with a 429 and no email', async () => {
    const stale = [60, 150, 300, 480, 660].map((s) => recentRow({ created_at: secondsAgo(s), expires_at: minutesFromNow(5) }));
    const { service, calls, emailChannel } = build([ok(EMPLOYEE_ROW), ok(null), ok(stale)]);

    const attempt = service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT);

    await expect(attempt).rejects.toBeInstanceOf(HttpException);
    await expect(attempt).rejects.toMatchObject({ status: 429 });
    expect(calls).toEqual(['employees', 'login_otps', 'login_otps']);
    expect(emailChannel.send).not.toHaveBeenCalled();
  });

  it('does not count codes that were used, so signing in and out repeatedly is allowed', async () => {
    const used = Array.from({ length: 8 }, (_, i) => recentRow({ created_at: secondsAgo(60 * (i + 1)), consumed_at: secondsAgo(55 * (i + 1)) }));
    const { service, calls, emailChannel } = build([ok(EMPLOYEE_ROW), ok(null), ok(used), ok(null)]);

    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).resolves.toMatchObject({ mfaRequired: true });

    expect(calls).toEqual(['employees', 'login_otps', 'login_otps', 'login_otps']);
    expect(emailChannel.send).toHaveBeenCalledTimes(1);
  });

  it('reports an unreachable database as unavailable when reading recent codes, and sends nothing', async () => {
    const { service, emailChannel } = build([ok(EMPLOYEE_ROW), ok(null), fail('TypeError: fetch failed')]);

    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(emailChannel.send).not.toHaveBeenCalled();
  });

  it('reports an unreachable database as unavailable when storing the code, and sends nothing', async () => {
    const { service, emailChannel } = build([ok(EMPLOYEE_ROW), ok(null), ok([]), fail('TypeError: fetch failed')]);

    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(emailChannel.send).not.toHaveBeenCalled();
  });
});

describe('AuthService checking a sign-in code', () => {
  const CODE = '654321';
  // Cost 4 keeps the hashing fast; bcrypt.compare reads the cost from the hash.
  const otpRow = (over: Record<string, unknown> = {}) => ({
    id: 'otp-1',
    otp_hash: bcrypt.hashSync(CODE, 4),
    expires_at: minutesFromNow(8),
    consumed_at: null,
    attempt_count: 0,
    access_token: sealPendingToken('token-1', SECRET, 'employee-1'),
    token_expires_at: SESSION.expires_at,
    ...over,
  });

  // Found 4 Dec 2026: the lock arrived with no warning, and a slow connection could use up the tries.
  it('says how many tries are left after a wrong code, and counts it', async () => {
    const { service, client, calls, auditService } = build([ok(EMPLOYEE_ROW), ok(otpRow()), ok([{ id: 'otp-1' }])]);

    await expect(service.verifyLoginOtp('VMMC-24-0009', 'staff', '000000', CONTEXT)).rejects.toThrow('Incorrect code. 4 attempts left.');

    // The try is counted only if no other request counted one since the row was read (the second .eq), and nothing else is written.
    expect(writeSpy(client, 2, 'update')).toHaveBeenCalledWith({ attempt_count: 1 });
    expect(calls).toEqual(['employees', 'login_otps', 'login_otps']);
    expect(auditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'LOGIN_FAILED', after: expect.objectContaining({ reason: 'invalid_login_otp' }) }));
  });

  it('uses the singular for the last try, and tells the person to log in again when none are left', async () => {
    const lastTry = build([ok(EMPLOYEE_ROW), ok(otpRow({ attempt_count: 3 })), ok([{ id: 'otp-1' }])]);
    await expect(lastTry.service.verifyLoginOtp('VMMC-24-0009', 'staff', '000000', CONTEXT)).rejects.toThrow('Incorrect code. 1 attempt left.');
    expect(lastTry.calls).toEqual(['employees', 'login_otps', 'login_otps']); // not locked yet: the session is kept

    const noneLeft = build([ok(EMPLOYEE_ROW), ok(otpRow({ attempt_count: 4 })), ok([{ id: 'otp-1' }]), ok(null)]);
    await expect(noneLeft.service.verifyLoginOtp('VMMC-24-0009', 'staff', '000000', CONTEXT)).rejects.toThrow('No attempts left');
    expect(writeSpy(noneLeft.client, 2, 'update')).toHaveBeenCalledWith({ attempt_count: 5 });
    // The fifth wrong try locks the code, so the session waiting behind it is dropped with it. (Not on the claim itself: a fifth
    // try that turns out to be RIGHT must still be able to open it.)
    expect(writeSpy(noneLeft.client, 3, 'update')).toHaveBeenCalledWith({ access_token: '' });
  });

  it('refuses a try that lost to another request without checking the code, even when the code is right', async () => {
    // The count moved since this row was read, so the claim matches no row: whoever claimed first is the one that gets checked.
    const { service, calls, auditService } = build([ok(EMPLOYEE_ROW), ok(otpRow()), ok([])]);

    await expect(service.verifyLoginOtp('VMMC-24-0009', 'staff', CODE, CONTEXT)).rejects.toThrow(new BadRequestException('Invalid or expired code.'));

    expect(calls).toEqual(['employees', 'login_otps', 'login_otps']); // no consumed_at update, no session handed out
    expect(auditService.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'LOGIN_FAILED', after: expect.objectContaining({ reason: 'login_otp_try_lost' }) }));
  });

  it('says the service is unavailable when the try cannot be recorded, and checks nothing', async () => {
    const { service, calls } = build([ok(EMPLOYEE_ROW), ok(otpRow()), fail('TypeError: fetch failed')]);

    await expect(service.verifyLoginOtp('VMMC-24-0009', 'staff', CODE, CONTEXT)).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(calls).toEqual(['employees', 'login_otps', 'login_otps']);
  });

  it('refuses even the right code once five wrong tries are used, without counting it', async () => {
    const { service, calls } = build([ok(EMPLOYEE_ROW), ok(otpRow({ attempt_count: 5 }))]);

    await expect(service.verifyLoginOtp('VMMC-24-0009', 'staff', CODE, CONTEXT)).rejects.toThrow('Too many incorrect attempts');

    expect(calls).toEqual(['employees', 'login_otps']);
  });

  it('gives the plain expired or missing message, without counting a try', async () => {
    const expired = build([ok(EMPLOYEE_ROW), ok(otpRow({ expires_at: secondsAgo(5) }))]);
    await expect(expired.service.verifyLoginOtp('VMMC-24-0009', 'staff', CODE, CONTEXT)).rejects.toThrow(new BadRequestException('Invalid or expired code.'));
    expect(expired.calls).toEqual(['employees', 'login_otps']);

    const missing = build([ok(EMPLOYEE_ROW), ok(null)]);
    await expect(missing.service.verifyLoginOtp('VMMC-24-0009', 'staff', CODE, CONTEXT)).rejects.toThrow(new BadRequestException('Invalid or expired code.'));
  });

  it('accepts the right code, marks it used, and returns the session stored with it', async () => {
    // employees, the code lookup, the try counted, mark-used, then the device bookkeeping that finishLogin does.
    const { service, client } = build([ok(EMPLOYEE_ROW), ok(otpRow()), ok([{ id: 'otp-1' }]), ok(null), ok(null), ok(null), ok(null)]);

    await expect(service.verifyLoginOtp('VMMC-24-0009', 'staff', CODE, CONTEXT)).resolves.toMatchObject({ accessToken: 'token-1' });

    expect(writeSpy(client, 2, 'update')).toHaveBeenCalledWith({ attempt_count: 1 });
    expect(writeSpy(client, 3, 'update')).toHaveBeenCalledWith({ consumed_at: expect.any(String), access_token: '' });
  });
});

describe('AuthService a sign-in that does not match', () => {
  // Someone on the staff list who had not signed up yet was only told the ID or password was invalid (project owner,
  // 9 Dec 2026). The hint is the same for everyone, so it never says which Employee IDs exist or have an account.
  it.each([
    ['an unknown Employee ID', null, PASSWORD_BAD],
    ['a wrong password', EMPLOYEE_ROW, PASSWORD_BAD],
    ['someone who has not signed up yet', { ...EMPLOYEE_ROW, auth_user_id: null }, PASSWORD_BAD],
  ])('says the same thing for %s, with where to start', async (_who, row, password) => {
    const { service } = build([ok(row)], password);

    await expect(service.login('VMMC-24-0009', 'pw', 'staff', CONTEXT)).rejects.toThrow(new UnauthorizedException(BAD_SIGN_IN));
  });
});
