import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { INACTIVE_ACCOUNT_MESSAGE, isActiveEmployee } from '../../common/employment-status';
import { SupabaseService } from '../../supabase/supabase.service';
import { RequestWithEmployee } from '../types/request-with-employee';
import { EmployeeContext, Role } from '../types/role';

@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  constructor(private readonly supabaseService: SupabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithEmployee>();
    const token = this.extractToken(request);
    if (!token) throw new UnauthorizedException('Missing bearer token.');

    // Verifying via Supabase Auth itself (rather than decoding locally) works
    // regardless of whether the project signs tokens with the legacy shared
    // HS256 secret or the newer per-project asymmetric (ES256) signing keys.
    const {
      data: { user },
      error,
    } = await this.supabaseService.getClient().auth.getUser(token);
    if (error || !user) throw new UnauthorizedException('Invalid or expired session.');

    const { data, error: employeeError } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('id, auth_user_id, employee_id, full_name, job_title, email, role, department_id, birth_date, employment_status')
      .eq('auth_user_id', user.id)
      .single();

    if (employeeError || !data) throw new UnauthorizedException('Account not found.');
    // A session that was already open when the person was made inactive stops working on its very next request.
    if (!isActiveEmployee(data.employment_status)) throw new UnauthorizedException(INACTIVE_ACCOUNT_MESSAGE);

    request.employee = {
      id: data.id,
      authUserId: data.auth_user_id,
      employeeId: data.employee_id,
      fullName: data.full_name,
      jobTitle: data.job_title,
      email: data.email,
      role: data.role as Role,
      departmentId: data.department_id,
      birthDate: data.birth_date,
      // Two-factor sign-in is required for every account (6 December 2026), so this is always true. The employees.two_factor_enabled
      // column is no longer read; the field stays so the profile response still says "on" to an older frontend.
      twoFactorEnabled: true,
    } satisfies EmployeeContext;

    return true;
  }

  private extractToken(request: RequestWithEmployee): string | null {
    const header = request.headers.authorization;
    if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length);

    const cookieHeader = request.headers.cookie;
    if (!cookieHeader) return null;

    for (const part of cookieHeader.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === 'vmmc_session') {
        return decodeURIComponent(rest.join('=')).trim() || null;
      }
    }

    return null;
  }
}
