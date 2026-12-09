import { BadRequestException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuditService } from '../audit/audit.service';
import type { EmailChannel } from '../notifications/channels/email.channel';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { AuthService } from './auth.service';

/**
 * The forgotten-password codes (HANDOFF row 33). Sign-in codes and sign-up codes stop after five wrong tries and are not issued
 * over and over; the password-reset code had neither limit, so anyone who knew an employee ID or email could try all million
 * six-digit codes, and could have the same person mailed without end. Runs the real service over the in-memory database.
 */
const SECRET = 'test-secret-for-reset-tokens';
const GENERIC = 'If that account exists, a code has been sent.';
const NOT_RIGHT = 'Invalid or expired code.';
const NURSE = { id: 'emp-1', auth_user_id: 'auth-1', employee_id: 'VMMC-25-0007', full_name: 'Nina Cruz', email: 'nina@vmmc.test', phone: '+639171234567' };

function build() {
  const db = new InMemoryDatabase();
  db.seed('employees', { ...NURSE });
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const send = jest.fn().mockResolvedValue({ status: 'SENT', providerRef: null, retryCount: 0 });
  const config = { getOrThrow: () => SECRET, get: () => undefined } as unknown as ConfigService;
  const service = new AuthService(supabase, config, new JwtService({}), audit as unknown as AuditService, { send } as unknown as EmailChannel);

  const mail = () => send.mock.calls.map(([to, subject, text]) => ({ to, subject, text: text as string }));
  /** The code in the newest email that carries one. */
  const code = () => /\b(\d{6})\b/.exec([...mail()].reverse().find((m) => /\b\d{6}\b/.test(m.text))?.text ?? '')?.[1] ?? '';
  const wrong = () => (code() === '000000' ? '111111' : '000000');
  const row = () => db.all('password_reset_otps');
  return { db, service, send, audit, mail, code, wrong, row };
}

const START = new Date('2026-12-10T08:00:00.000Z');
const later = (seconds: number) => jest.setSystemTime(new Date(START.getTime() + seconds * 1000));

beforeEach(() => {
  // Only the clock is faked: the password hashing and the in-memory database still need real promises.
  jest.useFakeTimers({ now: START, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('AuthService.forgotPassword - how often a code may be sent', () => {
  it('sends one code, and says the same thing whether or not the account exists', async () => {
    const { service, row, mail } = build();

    await expect(service.forgotPassword('nina@vmmc.test')).resolves.toEqual({ message: GENERIC });
    await expect(service.forgotPassword('nobody@vmmc.test')).resolves.toEqual({ message: GENERIC });

    expect(row()).toHaveLength(1);
    expect(mail()).toHaveLength(1);
  });

  it('a repeat within 30 seconds is answered by the code already on its way: no second code, no second email', async () => {
    const { service, row, mail } = build();
    await service.forgotPassword('nina@vmmc.test');
    later(10);

    await expect(service.forgotPassword('nina@vmmc.test')).resolves.toEqual({ message: GENERIC });

    expect(row()).toHaveLength(1);
    expect(mail()).toHaveLength(1);
  });

  it('after 30 seconds a new code is sent, and after five unused codes in 15 minutes no more are, still with the same answer', async () => {
    const { service, row, mail } = build();
    for (let i = 0; i < 5; i++) {
      later(i * 31);
      await service.forgotPassword('nina@vmmc.test');
    }
    expect(row()).toHaveLength(5);

    later(5 * 31);
    await expect(service.forgotPassword('nina@vmmc.test')).resolves.toEqual({ message: GENERIC });

    expect(row()).toHaveLength(5);
    expect(mail()).toHaveLength(5);

    later(16 * 60); // the early ones have aged out of the 15 minutes
    await service.forgotPassword('nina@vmmc.test');
    expect(row()).toHaveLength(6);
  });

  it('finds the account by its phone number too, and limits it the same way', async () => {
    const { service, row } = build();
    await service.forgotPassword('+639171234567');
    later(5);
    await service.forgotPassword('+639171234567');

    expect(row()).toHaveLength(1);
  });
});

describe('AuthService.verifyOtp - five wrong tries, however they arrive', () => {
  it('accepts the right code and hands out a short pass for choosing a new password', async () => {
    const { service, code } = build();
    await service.forgotPassword('nina@vmmc.test');

    const result = await service.verifyOtp('nina@vmmc.test', code());

    expect(result).toEqual({ resetToken: expect.any(String) });
  });

  it('counts every wrong try, and after five refuses even the right code', async () => {
    const { service, code, wrong, row } = build();
    await service.forgotPassword('nina@vmmc.test');
    const right = code();

    for (let i = 0; i < 5; i++) {
      await expect(service.verifyOtp('nina@vmmc.test', wrong())).rejects.toThrow(new BadRequestException(NOT_RIGHT));
    }

    expect(row()[0].attempt_count).toBe(5);
    await expect(service.verifyOtp('nina@vmmc.test', right)).rejects.toThrow(new BadRequestException(NOT_RIGHT));
  });

  it('the right code still works on the fifth try', async () => {
    const { service, code, wrong } = build();
    await service.forgotPassword('nina@vmmc.test');
    const right = code();
    for (let i = 0; i < 4; i++) await expect(service.verifyOtp('nina@vmmc.test', wrong())).rejects.toThrow();

    await expect(service.verifyOtp('nina@vmmc.test', right)).resolves.toEqual({ resetToken: expect.any(String) });
  });

  it('guesses sent all at once cannot beat the limit: of twenty at the same moment, no more than five are checked', async () => {
    const { service, code, wrong, row } = build();
    await service.forgotPassword('nina@vmmc.test');
    const right = code();
    const guess = wrong();

    // The right code is the LAST of twenty. Counted one at a time it would be the 20th try and be refused; sent together, each
    // of them used to read "0 tries so far" and be checked, so it got through.
    const tries = [...Array.from({ length: 19 }, () => guess), right];
    const results = await Promise.allSettled(tries.map((attempt) => service.verifyOtp('nina@vmmc.test', attempt)));

    expect(results[19].status).toBe('rejected');
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(0);
    expect(row()[0].attempt_count).toBeLessThanOrEqual(5);
  });

  it('a person who ran out of tries asks for a new code and uses it', async () => {
    const { service, code, wrong } = build();
    await service.forgotPassword('nina@vmmc.test');
    for (let i = 0; i < 5; i++) await expect(service.verifyOtp('nina@vmmc.test', wrong())).rejects.toThrow();
    later(31);

    await service.forgotPassword('nina@vmmc.test');

    await expect(service.verifyOtp('nina@vmmc.test', code())).resolves.toEqual({ resetToken: expect.any(String) });
  });

  it('says nothing different for an unknown address, an old code or a locked one, so none of them shows who has an account', async () => {
    const { service, code, wrong } = build();
    await service.forgotPassword('nina@vmmc.test');
    const right = code();
    for (let i = 0; i < 5; i++) await expect(service.verifyOtp('nina@vmmc.test', wrong())).rejects.toThrow();

    const locked = await service.verifyOtp('nina@vmmc.test', right).catch((e: BadRequestException) => e.message);
    const unknown = await service.verifyOtp('nobody@vmmc.test', right).catch((e: BadRequestException) => e.message);

    expect(locked).toBe(NOT_RIGHT);
    expect(unknown).toBe(NOT_RIGHT);
  });
});
