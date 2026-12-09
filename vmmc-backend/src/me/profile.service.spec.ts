import { Logger } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { SupabaseService } from '../supabase/supabase.service';
import { createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { ProfileService } from './profile.service';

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
  return { service: new ProfileService(supabaseService), updateUserById, getSignInEmail, calls, client };
}

/** The spy of a chain method on the Nth `.from()` call. */
function chainSpy(client: { from: unknown }, callIndex: number, method: string) {
  return ((client.from as jest.Mock).mock.results[callIndex].value as Record<string, jest.Mock>)[method];
}

afterEach(() => jest.restoreAllMocks());

describe('ProfileService.getProfile', () => {
  it("returns the person as the guard knows them, plus the name and code of their own department (one read, by their department id)", async () => {
    const { service, calls, client } = build([{ data: { name: 'Pulmonary Medicine', code: 'PUL' }, error: null }]);

    const result = await service.getProfile(EMPLOYEE);

    expect(result).toEqual({ ...EMPLOYEE, departmentName: 'Pulmonary Medicine', departmentCode: 'PUL' });
    expect(calls).toEqual(['departments']);
    expect(chainSpy(client, 0, 'select')).toHaveBeenCalledWith('name, code');
    expect(chainSpy(client, 0, 'eq')).toHaveBeenCalledWith('id', 'dept-1');
  });

  it('reads no department, and warns about nothing, for someone who has none (an administrator)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, calls } = build([]);
    const admin: EmployeeContext = { ...EMPLOYEE, role: 'ADMIN', departmentId: null };

    expect(await service.getProfile(admin)).toEqual({ ...admin, departmentName: null, departmentCode: null });
    expect(calls).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives a null name, not an error, when the department row is missing', async () => {
    const { service } = build([{ data: null, error: null }]);
    expect((await service.getProfile(EMPLOYEE)).departmentName).toBeNull();
  });

  it('gives a null name when the row has no name', async () => {
    const { service } = build([{ data: { name: null }, error: null }]);
    expect((await service.getProfile(EMPLOYEE)).departmentName).toBeNull();
  });

  it('still answers, with a null name, when the lookup fails, and logs why', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service } = build([{ data: { name: 'Should not be used' }, error: { message: 'connection reset' } }]);

    const result = await service.getProfile(EMPLOYEE);

    expect(result).toEqual({ ...EMPLOYEE, departmentName: null, departmentCode: null });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('connection reset'));
  });
});

describe('ProfileService.updateProfile', () => {
  // Real bug (confirmed live, 3 Dec 2026): saving a new email changed only employees.email, so the sign-in account kept
  // the old address and the person could no longer sign in. The two must change together.
  it('checks the address is free, then changes the sign-in account, then the profile row; stores it trimmed and lower-case', async () => {
    const { service, updateUserById, client, calls } = build([ADDRESS_FREE, { data: SAVED_ROW, error: null }]);

    const result = await service.updateProfile(EMPLOYEE, { email: '  New@VMMC.gov.ph ' });

    expect(result).toEqual(SAVED_ROW);
    expect(updateUserById).toHaveBeenCalledTimes(1);
    expect(updateUserById).toHaveBeenCalledWith('auth-1', { email: 'new@vmmc.gov.ph', email_confirm: true });
    expect(calls).toEqual(['employees', 'employees']); // the holder check, then the row update
    const fromMock = client.from as jest.Mock;
    expect(fromMock.mock.invocationCallOrder[0]).toBeLessThan(updateUserById.mock.invocationCallOrder[0]);
    expect(updateUserById.mock.invocationCallOrder[0]).toBeLessThan(fromMock.mock.invocationCallOrder[1]);
    expect(chainSpy(client, 1, 'update')).toHaveBeenCalledWith(expect.objectContaining({ email: 'new@vmmc.gov.ph' }));
  });

  it('leaves the sign-in account alone when the email is unchanged (the screen sends it on every save)', async () => {
    const { service, updateUserById, getSignInEmail, calls } = build([{ data: SAVED_ROW, error: null }]);

    await service.updateProfile(EMPLOYEE, { fullName: 'New Name', email: ' OLD@vmmc.gov.ph' });

    expect(updateUserById).not.toHaveBeenCalled();
    expect(getSignInEmail).not.toHaveBeenCalled();
    expect(calls).toEqual(['employees']); // just the update, no holder check
  });

  it('does not touch the sign-in account for a name or phone change', async () => {
    const { service, updateUserById } = build([{ data: SAVED_ROW, error: null }]);

    await service.updateProfile(EMPLOYEE, { phone: '+639171234567' });

    expect(updateUserById).not.toHaveBeenCalled();
  });

  // Real bug (found 5 Dec 2026 in the live test): a taken address got "Could not update the email address. Please try again."
  // because the refusal was recognised only by the shape of Supabase's error. Our own table is now asked first.
  it("refuses an address another employee already holds with the plain message, before touching the sign-in account", async () => {
    const { service, updateUserById, getSignInEmail, calls } = build([ADDRESS_HELD]);

    await expect(service.updateProfile(EMPLOYEE, { email: 'taken@vmmc.gov.ph' })).rejects.toThrow('already used by another account');

    expect(updateUserById).not.toHaveBeenCalled();
    expect(getSignInEmail).not.toHaveBeenCalled();
    expect(calls).toEqual(['employees']); // only the holder check; nothing was written
  });

  it('asks about the address case-insensitively, excluding the person themself, with pattern characters escaped', async () => {
    const { service, client } = build([ADDRESS_FREE, { data: SAVED_ROW, error: null }]);

    await service.updateProfile(EMPLOYEE, { email: 'first_last@vmmc.gov.ph' });

    expect(chainSpy(client, 0, 'ilike')).toHaveBeenCalledWith('email', 'first\\_last@vmmc.gov.ph'); // _ must match literally
    expect(chainSpy(client, 0, 'neq')).toHaveBeenCalledWith('id', 'employee-1');
  });

  it('gives the retry message, and changes nothing, if the holder check itself fails', async () => {
    const { service, updateUserById, calls } = build([{ data: null, error: { message: 'db down' } }]);

    await expect(service.updateProfile(EMPLOYEE, { email: 'new@vmmc.gov.ph' })).rejects.toThrow('Could not update the email address');

    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls).toEqual(['employees']);
  });

  it('still recognises Auth saying the address is taken (an account with no employee row), by code', async () => {
    const taken = { code: 'email_exists', message: 'A user with this email address has already been registered' };
    const { service, updateUserById, calls, client } = build([ADDRESS_FREE], [{ error: taken }]);

    await expect(service.updateProfile(EMPLOYEE, { email: 'taken@vmmc.gov.ph' })).rejects.toThrow('already used by another account');

    expect(updateUserById).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['employees']); // the profile row was never updated
    expect(chainSpy(client, 0, 'update')).not.toHaveBeenCalled();
  });

  it('recognises a taken address by the older message wording too', async () => {
    const { service } = build([ADDRESS_FREE], [{ error: { message: 'Email address already registered by another user' } }]);

    await expect(service.updateProfile(EMPLOYEE, { email: 'taken@vmmc.gov.ph' })).rejects.toThrow('already used by another account');
  });

  it('gives a retry message for any other sign-in account failure, and logs the real cause without the address', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, calls } = build([ADDRESS_FREE], [{ error: { status: 500, code: 'unexpected_failure', message: 'Database error updating user a@b.com' } }]);

    await expect(service.updateProfile(EMPLOYEE, { email: 'new@vmmc.gov.ph' })).rejects.toThrow('Could not update the email address');

    expect(calls).toEqual(['employees']);
    const logged = warn.mock.calls[0][0] as string;
    expect(logged).toContain('status 500');
    expect(logged).toContain('unexpected_failure');
    expect(logged).not.toContain('@'); // the address is blanked out
  });

  it('puts the sign-in account back to what it was when the profile row then fails', async () => {
    const { service, updateUserById } = build([ADDRESS_FREE, { data: null, error: { message: 'db down' } }], [], 'auth-address@vmmc.gov.ph');

    await expect(service.updateProfile(EMPLOYEE, { email: 'new@vmmc.gov.ph' })).rejects.toThrow('db down');

    expect(updateUserById).toHaveBeenCalledTimes(2);
    expect(updateUserById).toHaveBeenLastCalledWith('auth-1', { email: 'auth-address@vmmc.gov.ph', email_confirm: true });
  });

  it('maps a unique violation on the profile row to the same plain message, and still restores', async () => {
    // A race: the address was free at the check and taken by the time the row was written.
    const { service, updateUserById } = build([ADDRESS_FREE, { data: null, error: { code: '23505', message: 'duplicate key value' } }]);

    await expect(service.updateProfile(EMPLOYEE, { email: 'held@vmmc.gov.ph' })).rejects.toThrow('already used by another account');

    expect(updateUserById).toHaveBeenCalledTimes(2);
  });

  it('shows the original error, not the restore error, if the restore also fails', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service } = build([ADDRESS_FREE, { data: null, error: { message: 'db down' } }], [{ error: null }, { error: { message: 'restore failed' } }]);

    await expect(service.updateProfile(EMPLOYEE, { email: 'new@vmmc.gov.ph' })).rejects.toThrow('db down');

    expect(logError).toHaveBeenCalledWith(expect.stringContaining('auth-1'));
    expect(logError).toHaveBeenCalledWith(expect.not.stringContaining('@')); // the address itself is never logged
  });

  it('does nothing when there is nothing to update', async () => {
    const { service, updateUserById, calls } = build([]);

    await expect(service.updateProfile(EMPLOYEE, {})).resolves.toEqual({ message: 'Nothing to update.' });

    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});
