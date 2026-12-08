import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuditService } from '../audit/audit.service';
import type { EmailChannel } from '../notifications/channels/email.channel';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { createChain } from '../test-utils/supabase-chain-mock';
import { AuthService } from './auth.service';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { ImportsService } from '../imports/imports.service';
import type { EmployeeContext } from './types/role';

/**
 * Sign-up in three steps (team decision, 9 December 2026): ask for a code, prove the email with it, choose a password.
 *
 * Before, one request made the account at once with the shared password "password123", and the page said whether an email
 * belonged to someone on the staff list.
 */
const SENT = 'Check that email for a message from us. Nothing arrived? Check the address, or contact the administrator.';
const BAD_CODE = 'That code is not right, or it has expired. Check it, or ask for a new one.';
const SECRET = 'test-secret-for-sign-up-tokens';

const NURSE = {
  id: 'emp-1',
  auth_user_id: null,
  employee_id: 'VMMC-25-0007',
  full_name: 'Nina Cruz',
  email: 'nina@vmmc.test',
  department_id: 'dept-1',
  birth_date: '1990-03-20',
};

function build(rows: Record<string, unknown>[] = [NURSE]) {
  const db = new InMemoryDatabase();
  rows.forEach((row) => db.seed('employees', { ...row }));
  const createUser = jest.fn().mockResolvedValue({ data: { user: { id: 'auth-new' } }, error: null });
  const updateUserById = jest.fn().mockResolvedValue({ data: {}, error: null });
  Object.assign(db.client, { auth: { admin: { createUser, updateUserById } } });
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const send = jest.fn().mockResolvedValue({ status: 'SENT', providerRef: null, retryCount: 0 });
  const config = { getOrThrow: () => SECRET, get: () => undefined } as unknown as ConfigService;
  const service = new AuthService(
    supabase,
    config,
    new JwtService({}),
    audit as unknown as AuditService,
    { send } as unknown as EmailChannel,
  );

  const mail = () => send.mock.calls.map(([to, subject, text]) => ({ to, subject, text: text as string }));
  /** The code in the newest email that carries one. */
  const code = () => /\b(\d{6})\b/.exec([...mail()].reverse().find((m) => /\b\d{6}\b/.test(m.text))?.text ?? '')?.[1] ?? '';
  const wrong = () => (code() === '000000' ? '111111' : '000000');
  const employee = (id = 'emp-1') => db.all('employees').find((e) => e.id === id)!;
  const ask = (email = 'nina@vmmc.test') => service.signup(email, true);
  /** Ask for a code and prove the email with it. */
  const prove = async (type: 'PERMANENT' | 'COS' = 'PERMANENT') => {
    await service.signup('nina@vmmc.test', true);
    const proof = await service.verifySignupCode('nina@vmmc.test', code(), type);
    if (!('signupToken' in proof)) throw new Error('expected a sign-up pass');
    return proof;
  };

  return { db, service, createUser, updateUserById, audit, send, mail, code, wrong, employee, ask, prove };
}

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const later = (ms: number) => jest.setSystemTime(Date.now() + ms);
const fakeClock = () =>
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'],
  });

describe('asking for a sign-up code', () => {
  it('emails a code to someone on the staff list, and makes no account yet', async () => {
    const { ask, mail, code, createUser, employee } = build();

    await expect(ask()).resolves.toEqual({ message: SENT });

    expect(mail()).toHaveLength(1);
    expect(mail()[0].to).toBe('nina@vmmc.test');
    expect(code()).toMatch(/^\d{6}$/);
    expect(createUser).not.toHaveBeenCalled();
    expect(employee().auth_user_id).toBeNull();
  });

  // What that message holds, and what happens next, is in signup-join.spec.ts.
  it('answers the same for an address that is not on the list', async () => {
    const { ask } = build();

    await expect(ask('stranger@example.test')).resolves.toEqual({ message: SENT });
  });

  it('answers the same for someone who already has an account, and emails them that instead of a code', async () => {
    const { ask, mail, code } = build([{ ...NURSE, auth_user_id: 'auth-old' }]);

    await expect(ask()).resolves.toEqual({ message: SENT });

    expect(mail()).toHaveLength(1);
    expect(mail()[0].text).toContain('already have an account');
    expect(mail()[0].text).toContain('VMMC-25-0007');
    expect(code()).toBe('');
  });

  it('answers the same for someone who is not active, and sends nothing', async () => {
    const { ask, send } = build([{ ...NURSE, employment_status: 'INACTIVE' }]);

    await expect(ask()).resolves.toEqual({ message: SENT });

    expect(send).not.toHaveBeenCalled();
  });

  it('ignores capitals and spaces around the address', async () => {
    const { ask, send } = build();

    await ask('  Nina@VMMC.test ');

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('refuses without the privacy acknowledgment', async () => {
    const { service, send } = build();

    await expect(service.signup('nina@vmmc.test', false)).rejects.toBeInstanceOf(BadRequestException);

    expect(send).not.toHaveBeenCalled();
  });

  it('does not send a second email for an immediate repeat', async () => {
    const { ask, send } = build();

    await ask();
    await ask();

    expect(send).toHaveBeenCalledTimes(1);
  });

  // Saying "too many" would tell a stranger that the address is on the list.
  it('stops after five unused codes in a quarter of an hour, still with the same answer', async () => {
    fakeClock();
    const { ask, send } = build();

    for (let i = 0; i < 7; i++) {
      await expect(ask()).resolves.toEqual({ message: SENT });
      later(31_000);
    }

    expect(send).toHaveBeenCalledTimes(5);
  });

  it('limits the "you already have an account" email the same way', async () => {
    const { ask, send } = build([{ ...NURSE, auth_user_id: 'auth-old' }]);

    await ask();
    await ask();

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('says the service is unavailable, not "sent", when the staff list cannot be read', async () => {
    const broken = { from: () => createChain({ data: null, error: { message: 'offline' } }) };
    const service = new AuthService(
      { getClient: () => broken } as unknown as SupabaseService,
      {} as ConfigService,
      new JwtService({}),
      { log: jest.fn() } as unknown as AuditService,
      { send: jest.fn() } as unknown as EmailChannel,
    );

    await expect(service.signup('nina@vmmc.test', true)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('proving the email with the code', () => {
  it('gives a sign-up pass and says which Employee ID they have', async () => {
    const { prove, createUser } = build();

    await expect(prove()).resolves.toMatchObject({
      signupToken: expect.any(String),
      employeeId: 'VMMC-25-0007',
      recordType: 'PERMANENT',
      typeMatches: true,
    });
    expect(createUser).not.toHaveBeenCalled();
  });

  it('says when the choice does not match the record', async () => {
    const { prove } = build();

    await expect(prove('COS')).resolves.toMatchObject({ employeeId: 'VMMC-25-0007', recordType: 'PERMANENT', typeMatches: false });
  });

  it('works only once', async () => {
    const { ask, service, code } = build();
    await ask();
    await service.verifySignupCode('nina@vmmc.test', code(), 'PERMANENT');

    await expect(service.verifySignupCode('nina@vmmc.test', code(), 'PERMANENT')).rejects.toThrow(BAD_CODE);
  });

  it('stops accepting even the right code after five wrong tries', async () => {
    const { ask, service, code, wrong } = build();
    await ask();

    for (let i = 0; i < 5; i++) {
      await expect(service.verifySignupCode('nina@vmmc.test', wrong(), 'PERMANENT')).rejects.toThrow(BAD_CODE);
    }

    await expect(service.verifySignupCode('nina@vmmc.test', code(), 'PERMANENT')).rejects.toThrow(BAD_CODE);
  });

  it('still accepts the right code after four wrong tries', async () => {
    const { ask, service, code, wrong } = build();
    await ask();
    for (let i = 0; i < 4; i++) {
      await expect(service.verifySignupCode('nina@vmmc.test', wrong(), 'PERMANENT')).rejects.toThrow(BAD_CODE);
    }

    await expect(service.verifySignupCode('nina@vmmc.test', code(), 'PERMANENT')).resolves.toHaveProperty('signupToken');
  });

  it('refuses a code older than ten minutes', async () => {
    fakeClock();
    const { ask, service, code } = build();
    await ask();
    later(10 * 60_000 + 1000);

    await expect(service.verifySignupCode('nina@vmmc.test', code(), 'PERMANENT')).rejects.toThrow(BAD_CODE);
  });

  it('says the same thing for an address that is not on the list', async () => {
    const { service } = build();

    await expect(service.verifySignupCode('stranger@example.test', '123456', 'PERMANENT')).rejects.toThrow(BAD_CODE);
  });
});

describe('choosing the password', () => {
  it('makes the account with that password, keeps the ID, and emails it without the password', async () => {
    const { prove, service, createUser, employee, mail, audit } = build();
    const { signupToken } = await prove();

    await expect(service.completeSignup(signupToken, 'my-own-secret')).resolves.toMatchObject({ employeeId: 'VMMC-25-0007' });

    expect(createUser).toHaveBeenCalledWith(expect.objectContaining({ email: 'nina@vmmc.test', password: 'my-own-secret', email_confirm: true }));
    expect(employee()).toMatchObject({ auth_user_id: 'auth-new', employee_id: 'VMMC-25-0007', must_change_password: false });
    const ready = mail()[mail().length - 1];
    expect(ready.text).toContain('VMMC-25-0007');
    expect(ready.text).not.toContain('my-own-secret');
    expect(ready.text).not.toContain('password123');
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'ACCOUNT_CREATED', actorId: 'emp-1' }));
  });

  // The choice alone used to give the person a new Employee ID.
  it('never replaces a valid ID because the other type was chosen, and records the difference', async () => {
    const { prove, service, employee, audit } = build();
    const { signupToken } = await prove('COS');

    await service.completeSignup(signupToken, 'my-own-secret');

    expect(employee().employee_id).toBe('VMMC-25-0007');
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ACCOUNT_CREATED', after: { chosenType: 'COS', recordType: 'PERMANENT' } }),
    );
  });

  it('gives an ID of the chosen type when the record has none in a VMMC form', async () => {
    const { prove, service, employee } = build([{ ...NURSE, employee_id: 'TEMP-77' }]);
    const proof = await prove('COS');
    expect(proof).toMatchObject({ employeeId: null, recordType: null, typeMatches: true });

    await service.completeSignup(proof.signupToken, 'my-own-secret');

    expect(employee().employee_id).toMatch(/^VMMC-COS-\d{2}-0001$/);
  });

  it('refuses the old shared password', async () => {
    const { prove, service, createUser } = build();
    const { signupToken } = await prove();

    await expect(service.completeSignup(signupToken, 'password123')).rejects.toThrow('Please choose a different password.');

    expect(createUser).not.toHaveBeenCalled();
  });

  it('refuses a second account on the same pass', async () => {
    const { prove, service, createUser } = build();
    const { signupToken } = await prove();
    await service.completeSignup(signupToken, 'my-own-secret');

    await expect(service.completeSignup(signupToken, 'another-secret')).rejects.toThrow('You already have an account. Please log in.');

    expect(createUser).toHaveBeenCalledTimes(1);
  });

  it('refuses a made-up pass, and a password-reset pass', async () => {
    const { service, createUser } = build();
    const resetPass = await new JwtService({}).signAsync({ sub: 'emp-1', purpose: 'password_reset' }, { secret: SECRET });

    for (const token of ['made-up', resetPass]) {
      await expect(service.completeSignup(token, 'my-own-secret')).rejects.toThrow('Your sign-up has timed out. Please start again.');
    }
    expect(createUser).not.toHaveBeenCalled();
  });

  it('cannot be used to reset a password', async () => {
    const { prove, service, updateUserById } = build();
    const { signupToken } = await prove();

    await expect(service.resetPassword(signupToken, 'my-own-secret')).rejects.toThrow('Invalid or expired reset session.');

    expect(updateUserById).not.toHaveBeenCalled();
  });
});

// Forgot Password sends a code to anyone on the list, so someone with no account could reach the last step.
describe('Forgot Password by someone who has not signed up', () => {
  it('tells them to create an account instead of failing inside the sign-in service', async () => {
    const { service, updateUserById } = build();
    const resetPass = await new JwtService({}).signAsync({ sub: 'emp-1', purpose: 'password_reset' }, { secret: SECRET });

    await expect(service.resetPassword(resetPass, 'my-own-secret')).rejects.toThrow(
      'You do not have an account yet. Create one from the log in page.',
    );

    expect(updateUserById).not.toHaveBeenCalled();
  });
});

describe('someone added by the staff list', () => {
  it('creates their account with the email in the file, and keeps the employee ID the file gave', async () => {
    const { db, service, prove, employee } = build([]);
    db.seed('departments', { id: 'dept-1', name: 'Pulmonary Medicine', code: 'PUL' });
    const supabase = { getClient: () => db.client } as unknown as SupabaseService;
    const imports = new ImportsService(supabase, new ComplianceRecordService(supabase), { get: () => undefined } as unknown as ConfigService);
    const csv = ['employee_id,full_name,email,department,birth_date', 'vmmc-26-0100,Nina Cruz, Nina@VMMC.test ,PUL,1990-03-20'].join(String.fromCharCode(10));
    await imports.commit({ employeeId: 'VMMC-25-0026' } as EmployeeContext, 'STAFF', { buffer: Buffer.from(csv), size: csv.length } as Express.Multer.File);
    const added = db.all('employees')[0].id as string;

    const { signupToken } = await prove();
    await expect(service.completeSignup(signupToken, 'my-own-secret')).resolves.toMatchObject({ employeeId: 'VMMC-26-0100' });

    expect(employee(added).auth_user_id).toBe('auth-new');
  });
});
