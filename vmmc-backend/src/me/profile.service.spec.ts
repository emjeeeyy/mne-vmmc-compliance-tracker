import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { EmployeeContext } from '../auth/types/role';
import { EmailChannel } from '../notifications/channels/email.channel';
import { SupabaseService } from '../supabase/supabase.service';
import { createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { codeMatches, issueEmailChange, openEmailChange } from './email-change';
import { ProfileService } from './profile.service';

const SECRET = 'test-secret-for-the-profile-service';
const jwt = new JwtService();

const EMPLOYEE: EmployeeContext = {
  id: 'employee-1',
  authUserId: 'auth-1',
  employeeId: 'VMMC-24-0009',
  fullName: 'Test Employee',
  jobTitle: 'Staff Nurse',
  email: 'old@vmmc.gov.ph',
  role: 'STAFF',
  departmentId: 'dept-1',
  birthDate: '1990-01-01',
  twoFactorEnabled: false,
};

const SAVED_ROW = {
  id: 'employee-1',
  employee_id: 'VMMC-24-0009',
  full_name: 'Test Employee',
  job_title: 'Staff Nurse',
  email: 'new@vmmc.gov.ph',
  phone: null,
  role: 'STAFF',
  department_id: 'dept-1',
};

/** The "does another employee already hold this address?" read that now comes first when the email changes. */
const ADDRESS_FREE = { data: [], error: null };
const ADDRESS_HELD = { data: [{ id: 'employee-2' }], error: null };

type AuthResult = { error: unknown };

/** `authResults` are what successive `auth.admin.updateUserById` calls return (the change, then a possible restore). */
function build(chainResults: { data: unknown; error: unknown }[], authResults: AuthResult[] = [], authEmail = 'old@vmmc.gov.ph') {
  const { client, calls } = createSupabaseClientMock(chainResults);
  const updateUserById = jest.fn().mockResolvedValue({ error: null });
  for (const result of authResults) updateUserById.mockResolvedValueOnce(result);
  (client as unknown as { auth: unknown }).auth = { admin: { updateUserById } };
  const getSignInEmail = jest.fn().mockResolvedValue(authEmail);
  const supabaseService = { getClient: jest.fn(() => client), getSignInEmail } as unknown as SupabaseService;
  const send = jest.fn().mockResolvedValue({ status: 'SENT', providerRef: null, retryCount: 0 });
  const configService = { getOrThrow: jest.fn(() => SECRET) } as unknown as ConfigService;
  const service = new ProfileService(supabaseService, jwt, configService, { send } as unknown as EmailChannel);
  return { service, updateUserById, getSignInEmail, calls, client, send };
}

/** A pass and code as the service would have issued them to EMPLOYEE for a change to `to`. */
const mint = (to = 'new@vmmc.gov.ph', over: Partial<{ employeeId: string; from: string }> = {}) =>
  issueEmailChange(jwt, SECRET, { employeeId: EMPLOYEE.id, from: EMPLOYEE.email, to, ...over });

/** The spy of a chain method on the Nth `.from()` call. */
function chainSpy(client: { from: unknown }, callIndex: number, method: string) {
  return ((client.from as jest.Mock).mock.results[callIndex].value as Record<string, jest.Mock>)[method];
}

afterEach(() => jest.restoreAllMocks());

/** The read of the person's own mobile number, which comes first in `getProfile`. */
const PHONE_ON_FILE = { data: { phone: '+639171234567' }, error: null };
const NO_PHONE = { data: { phone: null }, error: null };

describe('ProfileService.getProfile', () => {
  it("returns the person as the guard knows them, plus their own mobile number and the name and code of their own department", async () => {
    const { service, calls, client } = build([PHONE_ON_FILE, { data: { name: 'Pulmonary Medicine', code: 'PUL' }, error: null }]);

    const result = await service.getProfile(EMPLOYEE);

    expect(result).toEqual({ ...EMPLOYEE, phone: '+639171234567', departmentName: 'Pulmonary Medicine', departmentCode: 'PUL' });
    expect(calls).toEqual(['employees', 'departments']);
    expect(chainSpy(client, 0, 'select')).toHaveBeenCalledWith('phone');
    expect(chainSpy(client, 0, 'eq')).toHaveBeenCalledWith('id', 'employee-1');
    expect(chainSpy(client, 1, 'select')).toHaveBeenCalledWith('name, code');
    expect(chainSpy(client, 1, 'eq')).toHaveBeenCalledWith('id', 'dept-1');
  });

  // Real bug (found 9 Dec 2026 in the staff-role review): the guard does not load the phone column, so this answer never
  // carried the saved number. The Profile screen always read "Not set" and its Mobile Number box was always empty, so a
  // saved number could be neither seen nor removed.
  it('carries the saved mobile number, so the Profile screen can show it and let the person change or remove it', async () => {
    const { service } = build([PHONE_ON_FILE, { data: { name: 'Pulmonary Medicine', code: 'PUL' }, error: null }]);
    expect((await service.getProfile(EMPLOYEE)).phone).toBe('+639171234567');
  });

  it('says null, not undefined, for someone with no mobile number on file', async () => {
    const { service } = build([NO_PHONE, { data: { name: 'Pulmonary Medicine', code: 'PUL' }, error: null }]);
    expect((await service.getProfile(EMPLOYEE)).phone).toBeNull();
  });

  it('reads the number, but no department, and warns about nothing, for someone who has none (an administrator)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, calls } = build([PHONE_ON_FILE]);
    const admin: EmployeeContext = { ...EMPLOYEE, role: 'ADMIN', departmentId: null };

    expect(await service.getProfile(admin)).toEqual({ ...admin, phone: '+639171234567', departmentName: null, departmentCode: null });
    expect(calls).toEqual(['employees']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives a null name, not an error, when the department row is missing', async () => {
    const { service } = build([NO_PHONE, { data: null, error: null }]);
    expect((await service.getProfile(EMPLOYEE)).departmentName).toBeNull();
  });

  it('gives a null name when the row has no name', async () => {
    const { service } = build([NO_PHONE, { data: { name: null }, error: null }]);
    expect((await service.getProfile(EMPLOYEE)).departmentName).toBeNull();
  });

  it('still answers, with a null name, when the lookup fails, and logs why', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service } = build([NO_PHONE, { data: { name: 'Should not be used' }, error: { message: 'connection reset' } }]);

    const result = await service.getProfile(EMPLOYEE);

    expect(result).toEqual({ ...EMPLOYEE, phone: null, departmentName: null, departmentCode: null });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('connection reset'));
  });

  it('still answers, with a null number and the department, when the number cannot be read, and logs why (the account menu must never fail on it)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service } = build([{ data: { phone: '+639170000000' }, error: { message: 'db down' } }, { data: { name: 'Pulmonary Medicine', code: 'PUL' }, error: null }]);

    const result = await service.getProfile(EMPLOYEE);

    expect(result).toEqual({ ...EMPLOYEE, phone: null, departmentName: 'Pulmonary Medicine', departmentCode: 'PUL' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
  });
});


describe('ProfileService.updateProfile', () => {
  it('does not touch the sign-in account for a name or phone change', async () => {
    const { service, updateUserById } = build([{ data: SAVED_ROW, error: null }]);

    await service.updateProfile(EMPLOYEE, { phone: '+639171234567' });

    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('leaves the sign-in account alone when the email is unchanged (an older screen sends it on every save)', async () => {
    const { service, updateUserById, getSignInEmail, calls, client } = build([{ data: SAVED_ROW, error: null }]);

    await service.updateProfile(EMPLOYEE, { fullName: 'New Name', email: ' OLD@vmmc.gov.ph' });

    expect(updateUserById).not.toHaveBeenCalled();
    expect(getSignInEmail).not.toHaveBeenCalled();
    expect(calls).toEqual(['employees']); // just the update, no holder check
    expect(chainSpy(client, 0, 'update').mock.calls[0][0] as Record<string, unknown>).not.toHaveProperty('email');
  });

  // Found 9 Dec 2026 (staff-role review): the new address took effect at once, with no proof that its owner could read it.
  // One mistyped letter and every sign-in code went to an address nobody owns: the person was locked out. The address now
  // changes only through requestEmailChange + confirmEmailChange, so this route must not be a way around the code.
  it('refuses a different email address, and writes nothing, so a typo can never become the sign-in address without a code', async () => {
    const { service, updateUserById, calls } = build([]);

    await expect(service.updateProfile(EMPLOYEE, { fullName: 'New Name', email: 'typo@vmmc.gov.ph' })).rejects.toThrow('code we send to the new address');

    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls).toEqual([]); // not even the name was saved
  });

  // Real bug (found 9 Dec 2026): the screen never sent a blank number, so a person could not take their number off the
  // account, and reminders kept going to the old one. A null clears it; the sign-in account is not involved.
  it('removes the mobile number when null is sent, and does not report "nothing to update"', async () => {
    const { service, updateUserById, client, calls } = build([{ data: { ...SAVED_ROW, phone: null }, error: null }]);

    const result = await service.updateProfile(EMPLOYEE, { phone: null });

    expect(result).toEqual({ ...SAVED_ROW, phone: null });
    expect(calls).toEqual(['employees']);
    expect(chainSpy(client, 0, 'update')).toHaveBeenCalledWith(expect.objectContaining({ phone: null }));
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('leaves the stored number alone when no phone is sent', async () => {
    const { service, client } = build([{ data: SAVED_ROW, error: null }]);

    await service.updateProfile(EMPLOYEE, { fullName: 'New Name' });

    expect(chainSpy(client, 0, 'update').mock.calls[0][0] as Record<string, unknown>).not.toHaveProperty('phone');
  });

  it('passes a failure to save the row on as its message', async () => {
    const { service } = build([{ data: null, error: { message: 'db down' } }]);
    await expect(service.updateProfile(EMPLOYEE, { fullName: 'New Name' })).rejects.toThrow('db down');
  });

  it('does nothing when there is nothing to update', async () => {
    const { service, updateUserById, calls } = build([]);

    await expect(service.updateProfile(EMPLOYEE, {})).resolves.toEqual({ message: 'Nothing to update.' });

    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

describe('ProfileService.requestEmailChange', () => {
  /** The six digits out of the email the service sent. */
  const codeIn = (send: jest.Mock) => /\b(\d{6})\b/.exec(send.mock.calls[0][2] as string)![1];

  it('emails a code to the NEW address only, writes nothing, and hands back a pass that the emailed code opens', async () => {
    const { service, updateUserById, send, calls, client } = build([ADDRESS_FREE]);

    const result = await service.requestEmailChange(EMPLOYEE, '  New@VMMC.gov.ph ');

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe('new@vmmc.gov.ph'); // to the new address, trimmed and lower-case; the old one hears nothing yet
    expect(result).toMatchObject({ sentTo: 'new@vmmc.gov.ph', expiresMinutes: 10 });
    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls).toEqual(['employees']); // only the "is it free?" read
    expect(chainSpy(client, 0, 'update')).not.toHaveBeenCalled();
    const opened = (await openEmailChange(jwt, SECRET, result.changeToken))!;
    expect(opened).toMatchObject({ employeeId: 'employee-1', from: 'old@vmmc.gov.ph', to: 'new@vmmc.gov.ph' });
    expect(codeMatches(SECRET, opened, codeIn(send))).toBe(true);
  });

  it('asks about the address case-insensitively, excluding the person themself, with pattern characters escaped', async () => {
    const { service, client } = build([ADDRESS_FREE]);

    await service.requestEmailChange(EMPLOYEE, 'first_last@vmmc.gov.ph');

    expect(chainSpy(client, 0, 'ilike')).toHaveBeenCalledWith('email', 'first\\_last@vmmc.gov.ph'); // _ must match literally
    expect(chainSpy(client, 0, 'neq')).toHaveBeenCalledWith('id', 'employee-1');
  });

  // Real bug (found 5 Dec 2026 in the live test): a taken address got "Could not update the email address. Please try again."
  // because the refusal was recognised only by the shape of Supabase's error. Our own table is asked first.
  it('refuses an address another employee already holds with the plain message, and sends nothing', async () => {
    const { service, send } = build([ADDRESS_HELD]);

    await expect(service.requestEmailChange(EMPLOYEE, 'taken@vmmc.gov.ph')).rejects.toThrow('already used by another account');

    expect(send).not.toHaveBeenCalled();
  });

  it('refuses the address the person already has, with no read and no email', async () => {
    const { service, send, calls } = build([]);

    await expect(service.requestEmailChange(EMPLOYEE, ' OLD@vmmc.gov.ph')).rejects.toThrow('already your email address');

    expect(send).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('gives the retry message, and sends nothing, if the holder check itself fails', async () => {
    const { service, send } = build([{ data: null, error: { message: 'db down' } }]);

    await expect(service.requestEmailChange(EMPLOYEE, 'new@vmmc.gov.ph')).rejects.toThrow('Could not update the email address');

    expect(send).not.toHaveBeenCalled();
  });

  it('says so when the email could not be sent, rather than leaving the person waiting for a code that is not coming', async () => {
    const { service, send } = build([ADDRESS_FREE]);
    send.mockResolvedValueOnce({ status: 'FAILED', providerRef: null, retryCount: 3 });

    await expect(service.requestEmailChange(EMPLOYEE, 'new@vmmc.gov.ph')).rejects.toThrow('could not send');
  });

  it('does not treat "email delivery is switched off" (logged only) as a failure', async () => {
    const { service, send } = build([ADDRESS_FREE]);
    send.mockResolvedValueOnce({ status: 'LOGGED', providerRef: null, retryCount: 0 });

    await expect(service.requestEmailChange(EMPLOYEE, 'new@vmmc.gov.ph')).resolves.toMatchObject({ sentTo: 'new@vmmc.gov.ph' });
  });
});

describe('ProfileService.confirmEmailChange', () => {
  const confirm = async (service: ProfileService, to = 'new@vmmc.gov.ph') => {
    const { code, token } = await mint(to);
    return service.confirmEmailChange(EMPLOYEE, { changeToken: token, code });
  };

  // Real bug (confirmed live, 3 Dec 2026): saving a new email changed only employees.email, so the sign-in account kept
  // the old address and the person could no longer sign in. The two must change together.
  it('checks the address is free, then changes the sign-in account, then the profile row; stores it trimmed and lower-case', async () => {
    const { service, updateUserById, client, calls } = build([ADDRESS_FREE, { data: SAVED_ROW, error: null }]);

    const result = await confirm(service, 'new@vmmc.gov.ph');

    expect(result).toEqual(SAVED_ROW);
    expect(updateUserById).toHaveBeenCalledTimes(1);
    expect(updateUserById).toHaveBeenCalledWith('auth-1', { email: 'new@vmmc.gov.ph', email_confirm: true });
    expect(calls).toEqual(['employees', 'employees']); // the holder check, then the row update
    const fromMock = client.from as jest.Mock;
    expect(fromMock.mock.invocationCallOrder[0]).toBeLessThan(updateUserById.mock.invocationCallOrder[0]);
    expect(updateUserById.mock.invocationCallOrder[0]).toBeLessThan(fromMock.mock.invocationCallOrder[1]);
    expect(chainSpy(client, 1, 'update')).toHaveBeenCalledWith(expect.objectContaining({ email: 'new@vmmc.gov.ph' }));
  });

  it('tells the OLD address that the sign-in email changed, naming only a masked form of the new one', async () => {
    const { service, send } = build([ADDRESS_FREE, { data: SAVED_ROW, error: null }]);

    await confirm(service, 'new@vmmc.gov.ph');

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe('old@vmmc.gov.ph');
    expect(send.mock.calls[0][2]).toContain('n***@vmmc.gov.ph');
    expect(send.mock.calls[0][2]).not.toContain('new@vmmc.gov.ph');
  });

  it('still succeeds when that notice cannot be sent (the change has already happened)', async () => {
    const { service, send } = build([ADDRESS_FREE, { data: SAVED_ROW, error: null }]);
    send.mockRejectedValueOnce(new Error('mail down'));

    await expect(confirm(service)).resolves.toEqual(SAVED_ROW);
  });

  it('refuses a wrong code, and writes nothing', async () => {
    const { service, updateUserById, send, calls } = build([]);
    const { code, token } = await mint();
    const wrong = code === '000000' ? '000001' : '000000';

    await expect(service.confirmEmailChange(EMPLOYEE, { changeToken: token, code: wrong })).rejects.toThrow('That code is not right');

    expect(updateUserById).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('refuses an expired pass, a forged one, and one that is not a pass at all', async () => {
    const { service, updateUserById, calls } = build([]);
    const expired = await jwt.signAsync({ sub: 'employee-1', purpose: 'email_change', from: 'old@vmmc.gov.ph', email: 'new@vmmc.gov.ph', h: 'x' }, { secret: SECRET, expiresIn: -30 });
    const forged = await jwt.signAsync({ sub: 'employee-1', purpose: 'email_change', from: 'old@vmmc.gov.ph', email: 'new@vmmc.gov.ph', h: 'x' }, { secret: 'not-the-secret', expiresIn: '10m' });

    for (const changeToken of [expired, forged, 'garbage']) {
      await expect(service.confirmEmailChange(EMPLOYEE, { changeToken, code: '123456' })).rejects.toThrow('expired');
    }

    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('refuses a pass that was issued to someone else, even with its right code', async () => {
    const { service, updateUserById, calls } = build([]);
    const { code, token } = await mint('new@vmmc.gov.ph', { employeeId: 'employee-2' });

    await expect(service.confirmEmailChange(EMPLOYEE, { changeToken: token, code })).rejects.toThrow('expired');

    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('refuses a pass whose "from" address is no longer the account address, so a spent pass cannot be used twice', async () => {
    const { service, updateUserById, calls } = build([]);
    const { code, token } = await mint('new@vmmc.gov.ph', { from: 'an-earlier-address@vmmc.gov.ph' });

    await expect(service.confirmEmailChange(EMPLOYEE, { changeToken: token, code })).rejects.toThrow('out of date');

    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('checks again, at the moment of the change, that nobody else took the address meanwhile', async () => {
    const { service, updateUserById, getSignInEmail, calls } = build([ADDRESS_HELD]);

    await expect(confirm(service, 'taken@vmmc.gov.ph')).rejects.toThrow('already used by another account');

    expect(updateUserById).not.toHaveBeenCalled();
    expect(getSignInEmail).not.toHaveBeenCalled();
    expect(calls).toEqual(['employees']); // only the holder check; nothing was written
  });

  it('gives the retry message, and changes nothing, if the holder check itself fails', async () => {
    const { service, updateUserById, calls } = build([{ data: null, error: { message: 'db down' } }]);

    await expect(confirm(service)).rejects.toThrow('Could not update the email address');

    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls).toEqual(['employees']);
  });

  it('still recognises Auth saying the address is taken (an account with no employee row), by code', async () => {
    const taken = { code: 'email_exists', message: 'A user with this email address has already been registered' };
    const { service, updateUserById, calls, client } = build([ADDRESS_FREE], [{ error: taken }]);

    await expect(confirm(service, 'taken@vmmc.gov.ph')).rejects.toThrow('already used by another account');

    expect(updateUserById).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['employees']); // the profile row was never updated
    expect(chainSpy(client, 0, 'update')).not.toHaveBeenCalled();
  });

  it('recognises a taken address by the older message wording too', async () => {
    const { service } = build([ADDRESS_FREE], [{ error: { message: 'Email address already registered by another user' } }]);

    await expect(confirm(service, 'taken@vmmc.gov.ph')).rejects.toThrow('already used by another account');
  });

  it('gives a retry message for any other sign-in account failure, and logs the real cause without the address', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, calls } = build([ADDRESS_FREE], [{ error: { status: 500, code: 'unexpected_failure', message: 'Database error updating user a@b.com' } }]);

    await expect(confirm(service)).rejects.toThrow('Could not update the email address');

    expect(calls).toEqual(['employees']);
    const logged = warn.mock.calls[0][0] as string;
    expect(logged).toContain('status 500');
    expect(logged).toContain('unexpected_failure');
    expect(logged).not.toContain('@'); // the address is blanked out
  });

  it('puts the sign-in account back to what it was when the profile row then fails', async () => {
    const { service, updateUserById } = build([ADDRESS_FREE, { data: null, error: { message: 'db down' } }], [], 'auth-address@vmmc.gov.ph');

    await expect(confirm(service)).rejects.toThrow('db down');

    expect(updateUserById).toHaveBeenCalledTimes(2);
    expect(updateUserById).toHaveBeenLastCalledWith('auth-1', { email: 'auth-address@vmmc.gov.ph', email_confirm: true });
  });

  it('sends no notice when the change did not happen', async () => {
    const { service, send } = build([ADDRESS_FREE, { data: null, error: { message: 'db down' } }]);

    await expect(confirm(service)).rejects.toThrow('db down');

    expect(send).not.toHaveBeenCalled();
  });

  it('maps a unique violation on the profile row to the same plain message, and still restores', async () => {
    // A race: the address was free at the check and taken by the time the row was written.
    const { service, updateUserById } = build([ADDRESS_FREE, { data: null, error: { code: '23505', message: 'duplicate key value' } }]);

    await expect(confirm(service, 'held@vmmc.gov.ph')).rejects.toThrow('already used by another account');

    expect(updateUserById).toHaveBeenCalledTimes(2);
  });

  it('shows the original error, not the restore error, if the restore also fails', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service } = build([ADDRESS_FREE, { data: null, error: { message: 'db down' } }], [{ error: null }, { error: { message: 'restore failed' } }]);

    await expect(confirm(service)).rejects.toThrow('db down');

    expect(logError).toHaveBeenCalledWith(expect.stringContaining('auth-1'));
    expect(logError).toHaveBeenCalledWith(expect.not.stringContaining('@')); // the address itself is never logged
  });
});
