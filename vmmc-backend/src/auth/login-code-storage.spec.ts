import { BadRequestException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuditService } from '../audit/audit.service';
import type { EmailChannel } from '../notifications/channels/email.channel';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { AuthService } from './auth.service';
import { openPendingToken } from './pending-session-seal';

/**
 * What the sign-in code table keeps (HANDOFF row 32). A row holds the session that was already made at the password step,
 * until the emailed code is typed. Before, it held the plain access token and was kept forever, so a read of that table was a
 * set of working sessions. Now the token is sealed, blanked as soon as the row is used or locked, and old rows are cleared.
 * The forgotten-password and sign-up code tables are cleared the same way.
 */
const SECRET = 'test-secret-for-sealing';
const SESSION_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhdXRoLTEifQ.c2lnbmF0dXJl';
const NURSE = { id: 'emp-1', auth_user_id: 'auth-1', employee_id: 'VMMC-25-0007', full_name: 'Nina Cruz', email: 'nina@vmmc.test' };
const DAY = 24 * 60 * 60_000;

function build() {
  const db = new InMemoryDatabase();
  db.seed('employees', { ...NURSE });
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const signInWithPassword = jest.fn().mockResolvedValue({ data: { session: { access_token: SESSION_TOKEN, expires_at: expiresAt } }, error: null });
  const supabase = { getClient: () => db.client, signInWithPassword } as unknown as SupabaseService;
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const send = jest.fn().mockResolvedValue({ status: 'SENT', providerRef: null, retryCount: 0 });
  const config = { getOrThrow: () => SECRET, get: () => undefined } as unknown as ConfigService;
  const service = new AuthService(supabase, config, new JwtService({}), audit as unknown as AuditService, { send } as unknown as EmailChannel);
  jest.spyOn(service as unknown as { recordDeviceLogin: () => Promise<void> }, 'recordDeviceLogin').mockResolvedValue(undefined);

  const context = { ipAddress: null, userAgent: null };
  const code = () => /\b(\d{6})\b/.exec(String(send.mock.calls.at(-1)?.[2] ?? ''))?.[1] ?? '';
  const wrong = () => (code() === '000000' ? '111111' : '000000');
  const start = () => service.login('VMMC-25-0007', 'a-password', 'staff', context);
  const finish = (otp: string) => service.verifyLoginOtp('VMMC-25-0007', 'staff', otp, context);
  const row = () => db.all('login_otps')[0];
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const oldCode = (table: string, extra: Record<string, unknown> = {}) =>
    db.seed(table, { employee_id: 'emp-1', otp_hash: 'x', expires_at: ago(DAY - 600_000), created_at: ago(DAY + 60_000), ...extra });
  return { db, service, send, code, wrong, start, finish, row, oldCode, ago };
}

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('the sign-in code table - the pending session', () => {
  it('stores the session sealed, never as the plain token', async () => {
    const { start, row } = build();

    await start();

    expect(row().access_token).not.toBe(SESSION_TOKEN);
    expect(String(row().access_token)).not.toContain('eyJ');
    expect(openPendingToken(String(row().access_token), SECRET, 'emp-1')).toBe(SESSION_TOKEN);
  });

  it('still signs the person in with the right code, and blanks the stored session once it is used', async () => {
    const { start, finish, code, row } = build();
    await start();

    const session = await finish(code());

    expect(session.accessToken).toBe(SESSION_TOKEN);
    expect(row().consumed_at).not.toBeNull();
    expect(row().access_token).toBe('');
  });

  it('blanks the stored session the moment the fifth wrong try locks the code', async () => {
    const { start, finish, wrong, row } = build();
    await start();

    for (let i = 0; i < 4; i++) {
      await expect(finish(wrong())).rejects.toThrow();
      expect(row().access_token).not.toBe('');
    }
    await expect(finish(wrong())).rejects.toThrow(/No attempts left/);

    expect(row().attempt_count).toBe(5);
    expect(row().access_token).toBe('');
  });

  it('asks the person to sign in again, and signs nobody in, when the stored session cannot be opened', async () => {
    const { db, start, finish, code, row } = build();
    await start();
    // What a row left from before sealing looks like: the plain token.
    await db.client.from('login_otps').update({ access_token: SESSION_TOKEN }).eq('id', row().id);

    await expect(finish(code())).rejects.toThrow(new BadRequestException('Your sign-in timed out. Please sign in again.'));
    expect(row().access_token).toBe('');
  });

  it('a row that cannot be opened is used up, so signing in again gets a fresh code instead of the dead one', async () => {
    const { db, send, start, finish, code, row } = build();
    await start();
    await db.client.from('login_otps').update({ access_token: SESSION_TOKEN }).eq('id', row().id);
    await expect(finish(code())).rejects.toThrow();

    await start();

    expect(db.all('login_otps')).toHaveLength(2);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('the code tables - old rows are cleared', () => {
  it('a new sign-in code clears sign-in rows older than a day, used or not, and keeps the recent ones', async () => {
    const { db, start, oldCode, ago } = build();
    oldCode('login_otps', { access_token: SESSION_TOKEN, token_expires_at: 1 });
    oldCode('login_otps', { access_token: SESSION_TOKEN, token_expires_at: 1, consumed_at: ago(DAY) });
    db.seed('login_otps', {
      employee_id: 'emp-1', otp_hash: 'x', expires_at: ago(-60_000), access_token: 'v1:x', token_expires_at: 1, consumed_at: ago(3_600_000), created_at: ago(3_600_000),
    });

    await start();

    expect(db.all('login_otps')).toHaveLength(2); // the hour-old used one, and the new one
    expect(db.all('login_otps').some((r) => r.access_token === SESSION_TOKEN)).toBe(false);
  });

  it('a new forgotten-password code clears reset rows older than a day', async () => {
    const { db, service, oldCode } = build();
    oldCode('password_reset_otps');

    await service.forgotPassword('nina@vmmc.test');

    expect(db.all('password_reset_otps')).toHaveLength(1);
  });

  it('a new sign-up code clears sign-up rows older than a day, for staff and for strangers alike', async () => {
    const { db, service, oldCode } = build();
    oldCode('signup_otps');
    oldCode('signup_otps', { employee_id: null, email: 'stranger@x.test' });

    await service.signup('nina@vmmc.test', true);

    expect(db.all('signup_otps')).toHaveLength(1);
  });

  it('does not stop a sign-in code being sent if the clearing fails', async () => {
    const { db, start, row } = build();
    const real = db.client.from.bind(db.client);
    jest.spyOn(db.client, 'from').mockImplementation(((table: string) => {
      const query = real(table);
      if (table === 'login_otps') Object.assign(query, { delete: () => ({ lt: () => Promise.resolve({ data: null, error: { message: 'boom' } }) }) });
      return query;
    }) as typeof db.client.from);

    await expect(start()).resolves.toMatchObject({ mfaRequired: true });
    expect(row()).toBeDefined();
  });
});
