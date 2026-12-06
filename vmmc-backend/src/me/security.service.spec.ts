import { UnauthorizedException } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { SupabaseService } from '../supabase/supabase.service';
import { BadRequestException } from '@nestjs/common';
import { SecurityService, TWO_FACTOR_REQUIRED_MESSAGE } from './security.service';

const EMPLOYEE: EmployeeContext = {
  id: 'employee-1',
  authUserId: 'auth-1',
  employeeId: 'VMMC-24-0009',
  fullName: 'Test Employee',
  jobTitle: 'Staff Nurse',
  email: 'contact@vmmc.gov.ph',
  role: 'STAFF',
  departmentId: 'dept-1',
  birthDate: '1990-01-01',
  twoFactorEnabled: false,
};

function build(signInError: unknown) {
  const signInWithPassword = jest.fn().mockResolvedValue({ error: signInError });
  const updateUserById = jest.fn().mockResolvedValue({ error: null });
  const supabaseService = {
    getClient: jest.fn(() => ({ auth: { admin: { updateUserById } } })),
    signInWithPassword,
  } as unknown as SupabaseService;
  return { service: new SecurityService(supabaseService), signInWithPassword, updateUserById };
}

describe('SecurityService.updateTwoFactor', () => {
  // Two-factor sign-in is required for every account (6 December 2026), so there is nothing to switch.
  const { service } = build(null);

  it('refuses to turn it off, with a plain message, and writes nothing', () => {
    expect(() => service.updateTwoFactor(false)).toThrow(new BadRequestException(TWO_FACTOR_REQUIRED_MESSAGE));
    expect(TWO_FACTOR_REQUIRED_MESSAGE).toBe('Two-factor authentication is required for every account and cannot be turned off.');
  });

  it('accepts "on" and says it is on, because it already is', () => {
    expect(service.updateTwoFactor(true)).toEqual({ twoFactorEnabled: true });
  });
});

describe('SecurityService.updatePassword', () => {
  // Same bug as sign-in: verifying the current password against employees.email failed once that address drifted from the
  // Auth account's, so "change password" said "Current password is incorrect" for a correct password. The shared helper
  // (SupabaseService.signInWithPassword) now handles the drift; this checks the call site goes through it.
  it('verifies the current password through the shared helper, then sets the new one', async () => {
    const { service, signInWithPassword, updateUserById } = build(null);

    await expect(service.updatePassword(EMPLOYEE, 'old-password', 'new-password-1')).resolves.toEqual({ message: 'Password updated.' });

    expect(signInWithPassword).toHaveBeenCalledWith('auth-1', 'contact@vmmc.gov.ph', 'old-password');
    expect(updateUserById).toHaveBeenCalledWith('auth-1', { password: 'new-password-1' });
  });

  it('refuses a wrong current password and does not change anything', async () => {
    const { service, updateUserById } = build({ message: 'Invalid login credentials' });

    await expect(service.updatePassword(EMPLOYEE, 'wrong', 'new-password-1')).rejects.toThrow(UnauthorizedException);

    expect(updateUserById).not.toHaveBeenCalled();
  });
});
