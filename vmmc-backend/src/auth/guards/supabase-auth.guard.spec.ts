import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { SupabaseService } from '../../supabase/supabase.service';
import { ChainResult, createSupabaseClientMock } from '../../test-utils/supabase-chain-mock';
import { SupabaseAuthGuard } from './supabase-auth.guard';

const EMPLOYEE = {
  id: 'employee-1',
  auth_user_id: 'auth-1',
  employee_id: 'VMMC-24-0009',
  full_name: 'Test Employee',
  job_title: 'Staff Nurse',
  email: 'contact@vmmc.gov.ph',
  role: 'STAFF',
  department_id: 'dept-1',
  birth_date: '1990-06-15',
  two_factor_enabled: false,
  employment_status: 'ACTIVE',
};

const ok = (data: unknown): ChainResult => ({ data, error: null });

function build(employeeResult: ChainResult, userResult: unknown = { data: { user: { id: 'auth-1' } }, error: null }) {
  const { client } = createSupabaseClientMock([employeeResult]);
  const getUser = jest.fn().mockResolvedValue(userResult);
  const supabaseService = { getClient: () => ({ ...client, auth: { getUser } }) } as unknown as SupabaseService;
  const request: Record<string, unknown> = { headers: { authorization: 'Bearer token-1' } };
  const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
  return { guard: new SupabaseAuthGuard(supabaseService), context, request, getUser };
}

describe('SupabaseAuthGuard', () => {
  it('lets an active employee through and puts them on the request', async () => {
    const { guard, context, request } = build(ok(EMPLOYEE));

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(request.employee).toMatchObject({ id: 'employee-1', employeeId: 'VMMC-24-0009', role: 'STAFF' });
  });

  // Found in the 3 Dec 2026 review: the guard never looked at employment_status, so a person set to "Inactive" kept a working
  // session. A session that is already open must stop on its next request.
  it('always reports two-factor as on, whatever the old switch in the row says (it is required for every account)', async () => {
    for (const stored of [false, null, true]) {
      const { guard, context, request } = build(ok({ ...EMPLOYEE, two_factor_enabled: stored }));
      await guard.canActivate(context);
      expect(request.employee).toMatchObject({ twoFactorEnabled: true });
    }
  });

  it('refuses an inactive employee with a clear message, even with a valid session', async () => {
    const { guard, context, request } = build(ok({ ...EMPLOYEE, employment_status: 'INACTIVE' }));

    await expect(guard.canActivate(context)).rejects.toThrow(new UnauthorizedException('This account is not active. Please contact the administrator.'));

    expect(request.employee).toBeUndefined();
  });

  it('treats any status other than exactly ACTIVE as not active (old free text, a missing value)', async () => {
    for (const status of ['On Leave', 'active', '', null, undefined]) {
      const { guard, context } = build(ok({ ...EMPLOYEE, employment_status: status }));
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    }
  });

  it('still refuses a missing token, a bad session and an unknown account', async () => {
    const noToken = build(ok(EMPLOYEE));
    (noToken.request as { headers: Record<string, string> }).headers = {};
    await expect(noToken.guard.canActivate(noToken.context)).rejects.toThrow('Missing bearer token.');

    const badSession = build(ok(EMPLOYEE), { data: { user: null }, error: { message: 'expired' } });
    await expect(badSession.guard.canActivate(badSession.context)).rejects.toThrow('Invalid or expired session.');

    const unknown = build(ok(null));
    await expect(unknown.guard.canActivate(unknown.context)).rejects.toThrow('Account not found.');
  });

  // Step 4 of the staff review: the website signs the person out and says so, but only for a 401 that means "this sign-in no
  // longer works". Every way the guard refuses must carry the code, or a person whose session ended gets a blank error instead.
  describe('tells the website the session has ended', () => {
    const codeOf = async (promise: Promise<unknown>) => {
      try {
        await promise;
      } catch (error) {
        return (error as UnauthorizedException).getResponse();
      }
      throw new Error('the guard let the request through');
    };

    it('on a missing token, an expired session, an unknown account and an inactive account', async () => {
      const noToken = build(ok(EMPLOYEE));
      (noToken.request as { headers: Record<string, string> }).headers = {};
      const badSession = build(ok(EMPLOYEE), { data: { user: null }, error: { message: 'expired' } });
      const unknown = build(ok(null));
      const inactive = build(ok({ ...EMPLOYEE, employment_status: 'INACTIVE' }));

      for (const { guard, context } of [noToken, badSession, unknown, inactive]) {
        expect(await codeOf(guard.canActivate(context))).toMatchObject({ code: 'SESSION_ENDED' });
      }
    });

    it('keeps the plain message for each, so an older website still shows it', async () => {
      const inactive = build(ok({ ...EMPLOYEE, employment_status: 'INACTIVE' }));

      expect(await codeOf(inactive.guard.canActivate(inactive.context))).toMatchObject({
        message: 'This account is not active. Please contact the administrator.',
      });
    });
  });
});
