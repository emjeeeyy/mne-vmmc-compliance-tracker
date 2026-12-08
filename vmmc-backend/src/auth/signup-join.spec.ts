import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuditService } from '../audit/audit.service';
import type { EmailChannel } from '../notifications/channels/email.channel';
import type { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { AuthService } from './auth.service';

/**
 * Someone who is not on the staff list (team decision, 9 December 2026): the same first two steps as everyone else, then
 * their details go to an administrator. Nothing about them is added to the staff list here.
 */
const SENT = 'Check that email for a message from us. Nothing arrived? Check the address, or contact the administrator.';
const BAD_CODE = 'That code is not right, or it has expired. Check it, or ask for a new one.';
const TIMED_OUT = 'Your sign-up has timed out. Please start again.';
const STRANGER = 'liza_santos@example.test';
const FORM = {
  fullName: 'Liza Santos',
  departmentId: 'd-pul',
  birthDate: '1996-05-14',
  dateHired: '2026-11-02',
  mobileNumber: '09171234567',
};

function build() {
  const db = new InMemoryDatabase();
  db.seed('departments', { id: 'd-pul', name: 'Pulmonary Medicine', code: 'PUL' });
  db.seed('departments', { id: 'd-onc', name: 'Oncology', code: 'ONC' });
  // The administrators' placeholder department: nobody asking to join belongs in it.
  db.seed('departments', { id: 'd-hr', name: 'Human Resources', code: 'HR' });
  db.seed('employees', {
    id: 'emp-1',
    auth_user_id: null,
    employee_id: 'VMMC-25-0007',
    full_name: 'Nina Cruz',
    email: 'Nina@VMMC.test',
    department_id: 'd-pul',
    birth_date: '1990-03-20',
  });
  const createUser = jest.fn();
  Object.assign(db.client, { auth: { admin: { createUser } } });
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const send = jest.fn().mockResolvedValue({ status: 'SENT', providerRef: null, retryCount: 0 });
  const config = { getOrThrow: () => 'test-secret', get: () => undefined } as unknown as ConfigService;
  const service = new AuthService(supabase, config, new JwtService({}), audit as unknown as AuditService, { send } as unknown as EmailChannel);

  const mail = () => send.mock.calls.map(([to, subject, text]) => ({ to: to as string, subject: subject as string, text: text as string }));
  const code = () => /\b(\d{6})\b/.exec([...mail()].reverse().find((m) => /\b\d{6}\b/.test(m.text))?.text ?? '')?.[1] ?? '';
  const wrong = () => (code() === '000000' ? '111111' : '000000');
  /** Ask for a code and prove the address with it. */
  const prove = async (type: 'PERMANENT' | 'COS' = 'COS', email = STRANGER) => {
    await service.signup(email, true);
    return service.verifySignupCode(email, code(), type);
  };
  const token = async () => {
    const proof = await prove();
    if (!('requestToken' in proof) || !proof.requestToken) throw new Error('expected a request pass');
    return proof.requestToken;
  };
  const requests = () => db.all('signup_requests');

  return { db, service, send, mail, code, wrong, prove, token, requests, audit, createUser };
}

const fakeClock = () =>
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'],
  });
const later = (ms: number) => jest.setSystemTime(Date.now() + ms);

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('asking for a code with an address that is not on the staff list', () => {
  it('emails a code, answers like for anyone else, and adds nobody', async () => {
    const { service, mail, code, db } = build();

    await expect(service.signup(STRANGER, true)).resolves.toEqual({ message: SENT });

    expect(mail()).toHaveLength(1);
    expect(mail()[0].to).toBe(STRANGER);
    expect(mail()[0].text).toContain('not on the staff list yet');
    expect(code()).toMatch(/^\d{6}$/);
    expect(db.all('signup_otps')).toEqual([expect.objectContaining({ employee_id: null, email: STRANGER })]);
    expect(db.all('employees')).toHaveLength(1);
  });

  it('knows someone on the list however their address was capitalised', async () => {
    const { service, mail } = build();

    await service.signup('nina@vmmc.test', true);

    expect(mail()[0].text).not.toContain('not on the staff list yet');
    expect(mail()[0].text).toContain('Hi Nina Cruz');
  });

  it('does not send a second email for an immediate repeat', async () => {
    const { service, send } = build();

    await service.signup(STRANGER, true);
    await service.signup(STRANGER, true);

    expect(send).toHaveBeenCalledTimes(1);
  });

  // The mail service allows only so many messages a day, and sign-in codes come out of the same allowance.
  it('stops writing to unknown addresses after thirty in a day, and still writes to people on the list', async () => {
    const { service, send, mail } = build();

    for (let i = 0; i < 35; i++) await expect(service.signup(`someone${i}@example.test`, true)).resolves.toEqual({ message: SENT });
    expect(send).toHaveBeenCalledTimes(30);

    await service.signup('nina@vmmc.test', true);
    expect(mail()[30].to).toBe('Nina@VMMC.test');
  });

  it('starts again the next day, and keeps no address from the day before', async () => {
    fakeClock();
    const { service, send, db } = build();
    for (let i = 0; i < 30; i++) await service.signup(`someone${i}@example.test`, true);
    later(24 * 60 * 60_000 + 1000);

    await service.signup(STRANGER, true);

    expect(send).toHaveBeenCalledTimes(31);
    expect(db.all('signup_otps')).toEqual([expect.objectContaining({ email: STRANGER })]);
  });
});

describe('proving an address that is not on the list', () => {
  it('gives a pass to send details, with the departments to choose from', async () => {
    const { prove, createUser } = build();

    await expect(prove()).resolves.toEqual({
      notOnList: true,
      requestToken: expect.any(String),
      departments: [
        { id: 'd-onc', name: 'Oncology' },
        { id: 'd-pul', name: 'Pulmonary Medicine' },
      ],
    });
    expect(createUser).not.toHaveBeenCalled();
  });

  it('refuses a wrong code, five of them, a used code and an old one', async () => {
    fakeClock();
    const { service, code, wrong } = build();
    await service.signup(STRANGER, true);
    for (let i = 0; i < 5; i++) await expect(service.verifySignupCode(STRANGER, wrong(), 'COS')).rejects.toThrow(BAD_CODE);
    await expect(service.verifySignupCode(STRANGER, code(), 'COS')).rejects.toThrow(BAD_CODE);

    later(31_000);
    await service.signup(STRANGER, true);
    await service.verifySignupCode(STRANGER, code(), 'COS');
    await expect(service.verifySignupCode(STRANGER, code(), 'COS')).rejects.toThrow(BAD_CODE);

    later(31_000);
    await service.signup(STRANGER, true);
    later(10 * 60_000 + 1000);
    await expect(service.verifySignupCode(STRANGER, code(), 'COS')).rejects.toThrow(BAD_CODE);
  });

  it('accepts a code only for the address it was sent to', async () => {
    const { service, code } = build();
    await service.signup(STRANGER, true);

    await expect(service.verifySignupCode('other@example.test', code(), 'COS')).rejects.toThrow(BAD_CODE);
    await expect(service.verifySignupCode('nina@vmmc.test', code(), 'COS')).rejects.toThrow(BAD_CODE);
  });
});

describe('sending the details', () => {
  it('leaves a request waiting for an administrator, and adds nobody', async () => {
    const { service, token, requests, db, audit, createUser } = build();

    await expect(service.requestToJoin(await token(), FORM)).resolves.toEqual({
      message: 'Your request was sent. We will email you when an administrator has decided.',
    });

    expect(requests()).toEqual([
      expect.objectContaining({
        email: STRANGER,
        full_name: 'Liza Santos',
        department_id: 'd-pul',
        job_title: null,
        birth_date: '1996-05-14',
        date_hired: '2026-11-02',
        phone: '09171234567',
        employment_type: 'COS',
        status: 'PENDING',
      }),
    ]);
    expect(db.all('employees')).toHaveLength(1);
    expect(createUser).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'SIGNUP_ACCESS_REQUESTED', actorId: null }));
  });

  it('keeps one waiting request per address', async () => {
    const { service, token, requests } = build();
    const pass = await token();
    await service.requestToJoin(pass, FORM);

    await expect(service.requestToJoin(pass, FORM)).resolves.toEqual({ message: 'Your request is already waiting for an administrator.' });

    expect(requests()).toHaveLength(1);
  });

  it('says it is already waiting when they prove the address again', async () => {
    fakeClock();
    const { service, token, prove } = build();
    await service.requestToJoin(await token(), FORM);
    later(31_000);

    await expect(prove()).resolves.toEqual({ waiting: true });
  });

  it('can be sent again after it was rejected', async () => {
    fakeClock();
    const { service, token, requests, db } = build();
    await service.requestToJoin(await token(), FORM);
    await db.client.from('signup_requests').update({ status: 'REJECTED' }).eq('email', STRANGER);
    later(31_000);

    await service.requestToJoin(await token(), FORM);

    expect(requests().map((r) => r.status)).toEqual(['REJECTED', 'PENDING']);
  });

  it('checks the details', async () => {
    const { service, token, requests } = build();

    await expect(service.requestToJoin(await token(), { ...FORM, dateHired: '' })).rejects.toThrow('Please check the date you were hired.');

    expect(requests()).toHaveLength(0);
  });

  it("refuses the administrators' placeholder department, which is not offered either", async () => {
    const { service, token, requests } = build();

    await expect(service.requestToJoin(await token(), { ...FORM, departmentId: 'd-hr' })).rejects.toThrow('Please choose your department.');

    expect(requests()).toHaveLength(0);
  });

  it('refuses when the address has joined the staff list meanwhile', async () => {
    const { service, token, requests, db } = build();
    const pass = await token();
    db.seed('employees', { id: 'emp-2', employee_id: 'VMMC-26-0001', full_name: 'Liza Santos', email: STRANGER, department_id: 'd-pul', birth_date: '1996-05-14' });

    await expect(service.requestToJoin(pass, FORM)).rejects.toThrow('That email is now on the staff list. Start again to create your account.');

    expect(requests()).toHaveLength(0);
  });

  it('accepts only its own pass, which opens nothing else', async () => {
    const { service, token, createUser } = build();
    const pass = await token();
    const signupPass = await new JwtService({}).signAsync({ sub: 'emp-1', purpose: 'signup', type: 'COS' }, { secret: 'test-secret' });

    await expect(service.requestToJoin('made-up', FORM)).rejects.toThrow(TIMED_OUT);
    await expect(service.requestToJoin(signupPass, FORM)).rejects.toThrow(TIMED_OUT);
    await expect(service.completeSignup(pass, 'my-own-secret')).rejects.toThrow(TIMED_OUT);
    await expect(service.resetPassword(pass, 'my-own-secret')).rejects.toThrow('Invalid or expired reset session.');
    expect(createUser).not.toHaveBeenCalled();
  });
});
