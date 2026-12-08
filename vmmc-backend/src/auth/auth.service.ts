import { randomInt } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuditService } from '../audit/audit.service';
import { getNextEmployeeId, normalizeEmployeeId, validateEmployeeId } from '../common/assert-access';
import { describeUserAgent } from '../common/describe-user-agent';
import { INACTIVE_ACCOUNT_MESSAGE, isActiveEmployee } from '../common/employment-status';
import { EmailChannel } from '../notifications/channels/email.channel';
import { buildLoginOtpEmail } from '../notifications/email-templates/login-otp.template';
import { buildOtpEmail } from '../notifications/email-templates/otp.template';
import { SupabaseService } from '../supabase/supabase.service';
import { decideLoginOtpIssue, LOGIN_OTP_ISSUE_WINDOW_MS } from './login-otp-limits';
import { Role } from './types/role';
import { manilaYear } from '../common/manila-date';

const OTP_TTL_MINUTES = 10;
const LOGIN_OTP_TTL_MINUTES = 10;
const LOGIN_OTP_MAX_ATTEMPTS = 5;
/** Shown when the database could not be reached. It used to surface as "Invalid Employee ID or password" or "Invalid or
 * expired code", which sent people off retyping something that was right. */
const SERVICE_UNAVAILABLE_MESSAGE = 'The service is temporarily unavailable. Please try again in a moment.';
const RESET_TOKEN_TTL = '5m';
const RESET_TOKEN_PURPOSE = 'password_reset';
const DEFAULT_PASSWORD = 'password123';
/** One message for an unknown ID, a wrong password and a person who has not signed up, so it tells a stranger nothing. */
const BAD_SIGN_IN = 'Invalid Employee ID or password. First time here? Create your account first.';

interface EmployeeRow {
  id: string;
  auth_user_id: string | null;
  employee_id: string;
  full_name: string;
  job_title: string | null;
  email: string;
  phone: string | null;
  role: Role;
  department_id: string;
  must_change_password?: boolean;
  employment_status?: string;
}

/** The two values out of a Supabase session that issueLoginOtp() stores and finishLogin() hands back. login() takes them
 * from signInWithPassword(); the session actually returned always comes back out of a login_otps row (post-2FA). */
interface SessionLike {
  access_token: string;
  expires_at?: number;
}

const PORTAL_ROLES: Record<'staff' | 'admin', Role[]> = {
  staff: ['STAFF', 'UNIT_HEAD'],
  admin: ['ADMIN'],
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    private readonly emailChannel: EmailChannel,
  ) {}

  async login(
    employeeId: string,
    password: string,
    portal: 'staff' | 'admin',
    context: { ipAddress: string | null; userAgent: string | null },
  ) {
    const employee = await this.findEmployeeByEmployeeId(employeeId);
    if (!employee) {
      await this.logLoginFailure(null, context, { employeeId, reason: 'employee_not_found' });
      throw new UnauthorizedException(BAD_SIGN_IN);
    }

    // Tries the contact address as before, and only on a failure asks Auth for its own address (SupabaseService.signInWithPassword).
    const { data, error } = await this.supabaseService.signInWithPassword(employee.auth_user_id, employee.email, password);
    if (error || !data.session) {
      await this.logLoginFailure(employee.id, context, { employeeId, reason: 'invalid_credentials' });
      throw new UnauthorizedException(BAD_SIGN_IN);
    }

    if (!PORTAL_ROLES[portal].includes(employee.role)) {
      await this.logLoginFailure(employee.id, context, { employeeId, reason: 'wrong_portal', portal });
      throw new ForbiddenException('This account is not authorized for the selected portal.');
    }

    // Checked after the password, so it never tells a stranger which employee IDs exist, and before any code is sent.
    if (!isActiveEmployee(employee.employment_status)) {
      await this.logLoginFailure(employee.id, context, { employeeId, reason: 'account_inactive' });
      throw new ForbiddenException(INACTIVE_ACCOUNT_MESSAGE);
    }

    // Two-factor sign-in is required for every account (team decision, 6 December 2026; the paper's NFR-1 and FR-1.1).
    // A correct password never opens a session by itself: the only way to one is the code step, verifyLoginOtp(). The old
    // per-person employees.two_factor_enabled switch is no longer read, so a row that still says false changes nothing.
    await this.issueLoginOtp(employee, data.session);
    return { mfaRequired: true as const, employeeId: employee.employee_id, portal };
  }

  /** The last step of a sign-in: audits the LOGIN, records the device, and shapes the real session response. Only
   * verifyLoginOtp() reaches it, after the emailed code has been checked: logging a LOGIN or recording a device for a
   * password-only attempt would be premature, because the person still needs their second factor. */
  private async finishLogin(employee: EmployeeRow, session: SessionLike, context: { ipAddress: string | null; userAgent: string | null }) {
    await this.auditService.log({
      actorId: employee.id,
      action: 'LOGIN',
      entityType: 'auth',
      entityId: employee.id,
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
    });
    await this.recordDeviceLogin(employee.id, context.userAgent);

    return {
      accessToken: session.access_token,
      expiresAt: session.expires_at,
      user: this.toPublicUser(employee),
      mustChangePassword: Boolean(employee.must_change_password),
    };
  }

  /** Stashes the session signInWithPassword() already minted — there's no password to re-check in
   * verifyLoginOtp(), only employeeId/portal/otp, so this is the only place a session can come
   * from once the OTP step starts. See the migration's comment on login_otps for the full reasoning. */
  private async issueLoginOtp(employee: EmployeeRow, session: SessionLike) {
    // session.expires_at is typed optional by the Supabase SDK, but a session that just came
    // straight out of a successful signInWithPassword() always has one in practice — guarded
    // explicitly so a missing value fails with a clear message here, not an opaque NOT NULL
    // constraint violation from the insert below.
    if (!session.expires_at) throw new BadRequestException('Unable to start the login verification step.');

    // How often a code may be issued (login-otp-limits.ts): a repeat of a login that was only just answered reuses the code
    // already on its way, and an account that keeps asking without using any is held back for a few minutes.
    const client = this.supabaseService.getClient();
    const since = new Date(Date.now() - LOGIN_OTP_ISSUE_WINDOW_MS).toISOString();
    const { data: recent, error: recentError } = await client
      .from('login_otps')
      .select('created_at, expires_at, consumed_at, attempt_count')
      .eq('employee_id', employee.id)
      .gte('created_at', since);
    if (recentError) {
      this.logger.error(`Could not read recent sign-in codes: ${recentError.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    const decision = decideLoginOtpIssue(recent ?? [], LOGIN_OTP_MAX_ATTEMPTS);
    if (decision === 'reuse') return;
    if (decision === 'blocked') {
      throw new HttpException('Too many codes have been requested. Please wait a few minutes, then try again.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const otpHash = await bcrypt.hash(otp, 10);
    const expiresAt = new Date(Date.now() + LOGIN_OTP_TTL_MINUTES * 60_000).toISOString();

    const { error } = await client.from('login_otps').insert({
      employee_id: employee.id,
      otp_hash: otpHash,
      expires_at: expiresAt,
      access_token: session.access_token,
      token_expires_at: session.expires_at,
    });
    if (error) {
      this.logger.error(`Could not store a sign-in code: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }

    const otpEmail = buildLoginOtpEmail({
      name: employee.full_name,
      code: otp,
      expiresMinutes: LOGIN_OTP_TTL_MINUTES,
      requestedAt: new Date(),
    });
    // Deliberately not awaited: the code is already stored and checkable the moment this
    // returns, and send() can never reject (it catches its own retries) — but a slow/stuck
    // SMTP connection must never hold the login request itself hostage. See email.channel.ts.
    void this.emailChannel.send(employee.email, otpEmail.subject, otpEmail.text, otpEmail.html);
  }

  async verifyLoginOtp(
    employeeId: string,
    portal: 'staff' | 'admin',
    otp: string,
    context: { ipAddress: string | null; userAgent: string | null },
  ) {
    const employee = await this.findEmployeeByEmployeeId(employeeId);
    if (!employee) throw new UnauthorizedException('Invalid Employee ID or code.');

    const { data, error } = await this.supabaseService
      .getClient()
      .from('login_otps')
      .select('id, otp_hash, expires_at, consumed_at, attempt_count, access_token, token_expires_at')
      .eq('employee_id', employee.id)
      .is('consumed_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    // A failed lookup is the database being unreachable, not a wrong code: say so, and do not count it as an attempt.
    if (error) {
      this.logger.error(`Could not read the sign-in code: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    if (!data) throw new BadRequestException('Invalid or expired code.');

    if (new Date(data.expires_at).getTime() < Date.now()) {
      throw new BadRequestException('Invalid or expired code.');
    }

    // Checked before the hash compare, not after — a locked-out attempt shouldn't still get a
    // real pass/fail verdict on whatever code they just typed.
    if (data.attempt_count >= LOGIN_OTP_MAX_ATTEMPTS) {
      await this.logLoginFailure(employee.id, context, { employeeId, reason: 'login_otp_locked' });
      throw new BadRequestException('Too many incorrect attempts. Please log in again to request a new code.');
    }

    const matches = await bcrypt.compare(otp, data.otp_hash);
    if (!matches) {
      await this.supabaseService
        .getClient()
        .from('login_otps')
        .update({ attempt_count: data.attempt_count + 1 })
        .eq('id', data.id);
      await this.logLoginFailure(employee.id, context, { employeeId, reason: 'invalid_login_otp' });
      // Say how many tries are left, so the lock never arrives without warning.
      const attemptsLeft = LOGIN_OTP_MAX_ATTEMPTS - (data.attempt_count + 1);
      throw new BadRequestException(
        attemptsLeft > 0
          ? `Incorrect code. ${attemptsLeft} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`
          : 'Incorrect code. No attempts left: please log in again to request a new code.',
      );
    }

    if (!PORTAL_ROLES[portal].includes(employee.role)) {
      throw new ForbiddenException('This account is not authorized for the selected portal.');
    }

    // Made inactive between the password step and the code step: stop here, and leave the session unissued.
    if (!isActiveEmployee(employee.employment_status)) {
      await this.logLoginFailure(employee.id, context, { employeeId, reason: 'account_inactive' });
      throw new ForbiddenException(INACTIVE_ACCOUNT_MESSAGE);
    }

    await this.supabaseService
      .getClient()
      .from('login_otps')
      .update({ consumed_at: new Date().toISOString() })
      .eq('id', data.id);

    return this.finishLogin(employee, { access_token: data.access_token, expires_at: data.token_expires_at }, context);
  }

  async signup(email: string, employmentType: 'PERMANENT' | 'COS' | undefined, privacyAcknowledged: boolean) {
    if (!privacyAcknowledged) {
      throw new BadRequestException('Please acknowledge the Privacy Notice before creating an account.');
    }

    const normalizedType: 'PERMANENT' | 'COS' = employmentType ?? 'PERMANENT';
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      throw new BadRequestException('Please enter a valid email address.');
    }

    const employee = await this.findEmployeeByContact(trimmedEmail);
    if (!employee) throw new BadRequestException('No employee matches that email. Please contact the administrator.');
    if (employee.auth_user_id) throw new BadRequestException('This employee already has an account.');

    const currentYear = manilaYear();
    const existingEmployeeIds = await this.listEmployeeIdsByType(normalizedType);
    const existingEmployeeId = employee.employee_id?.trim();

    let assignedEmployeeId = existingEmployeeId?.trim().toUpperCase();
    if (assignedEmployeeId) {
      try {
        validateEmployeeId(assignedEmployeeId, normalizedType);
      } catch {
        assignedEmployeeId = getNextEmployeeId(normalizedType, existingEmployeeIds, currentYear);
      }
    } else {
      assignedEmployeeId = getNextEmployeeId(normalizedType, existingEmployeeIds, currentYear);
    }

    const { data: created, error: createError } = await this.supabaseService.getClient().auth.admin.createUser({
      email: employee.email,
      password: DEFAULT_PASSWORD,
      email_confirm: true,
      user_metadata: { employee_id: assignedEmployeeId },
    });
    if (createError || !created?.user) throw new BadRequestException(createError?.message ?? 'Unable to create the account.');

    const { error: linkError } = await this.supabaseService
      .getClient()
      .from('employees')
      .update({ employee_id: assignedEmployeeId, auth_user_id: created.user.id, must_change_password: true })
      .eq('id', employee.id);
    if (linkError) throw new BadRequestException(linkError.message);

    const accountEmail = {
      subject: 'Your VMMC employee account is ready',
      text: `Your VMMC employee account has been created.\n\nEmployee ID: ${assignedEmployeeId}\nDefault password: password123\n\nSign in with your employee ID and change your password on first login.`,
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1f2937;">
          <h2 style="margin-bottom: 12px;">Your VMMC employee account is ready</h2>
          <p>Your employee ID has been assigned:</p>
          <p><strong>${assignedEmployeeId}</strong></p>
          <p>Default password: <strong>password123</strong></p>
          <p>Sign in with your employee ID and change your password on first login.</p>
        </div>
      `,
    };
    const emailResult = await this.emailChannel.send(employee.email, accountEmail.subject, accountEmail.text, accountEmail.html);

    await this.auditService.log({
      actorId: employee.id,
      action: 'ACCOUNT_CREATED',
      entityType: 'auth',
      entityId: employee.id,
    });

    return {
      employeeId: assignedEmployeeId,
      emailStatus: emailResult.status,
      message:
        emailResult.status === 'SENT'
          ? 'Account created. The account details email was accepted by the email provider.'
          : 'Account created, but the account details email was not sent. Use the credentials shown here and contact support if needed.',
    };
  }

  async completeFirstLoginPasswordChange(employeeId: string, currentPassword: string, newPassword: string) {
    const employee = await this.findEmployeeByEmployeeId(employeeId);
    if (!employee) throw new UnauthorizedException('Invalid Employee ID or password.');
    if (!employee.must_change_password) {
      throw new BadRequestException('This account does not require a password change.');
    }

    const { error } = await this.supabaseService.signInWithPassword(employee.auth_user_id, employee.email, currentPassword);
    if (error) {
      await this.auditService.log({ actorId: employee.id, action: 'PASSWORD_CHANGE_FAILED', entityType: 'auth', entityId: employee.id });
      throw new UnauthorizedException('Current password is incorrect.');
    }

    const { error: updateError } = await this.supabaseService.getClient().auth.admin.updateUserById(employee.auth_user_id!, {
      password: newPassword,
    });
    if (updateError) throw new BadRequestException(updateError.message);

    const { error: markError } = await this.supabaseService
      .getClient()
      .from('employees')
      .update({ must_change_password: false })
      .eq('id', employee.id);
    if (markError) throw new BadRequestException(markError.message);

    await this.auditService.log({
      actorId: employee.id,
      action: 'PASSWORD_CHANGED',
      entityType: 'auth',
      entityId: employee.id,
    });

    return { message: 'Password updated. You can now sign in with your new password.' };
  }

  async forgotPassword(contact: string) {
    const employee = await this.findEmployeeByContact(contact);
    await this.auditService.log({
      actorId: employee?.id ?? null,
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'auth',
      entityId: employee?.id ?? null,
    });

    // Always return the same generic response — don't reveal whether the contact matched an account.
    if (!employee) return { message: 'If that account exists, a code has been sent.' };

    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const otpHash = await bcrypt.hash(otp, 10);
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60_000).toISOString();

    const { error } = await this.supabaseService
      .getClient()
      .from('password_reset_otps')
      .insert({ employee_id: employee.id, otp_hash: otpHash, expires_at: expiresAt });
    if (error) throw new BadRequestException(error.message);

    // EmailChannel itself falls back to logging (`[DEV EMAIL] ...`) when SMTP_USER/SMTP_PASSWORD
    // aren't configured, so this is safe to call unconditionally in every environment.
    const otpEmail = buildOtpEmail({
      name: employee.full_name,
      code: otp,
      expiresMinutes: OTP_TTL_MINUTES,
      requestedAt: new Date(),
    });
    // Same reasoning as issueLoginOtp(): don't let a slow/stuck SMTP connection hold this
    // request hostage — the response below doesn't depend on the email having actually sent yet.
    void this.emailChannel.send(employee.email, otpEmail.subject, otpEmail.text, otpEmail.html);

    return { message: 'If that account exists, a code has been sent.' };
  }

  async verifyOtp(contact: string, otp: string) {
    const employee = await this.findEmployeeByContact(contact);
    if (!employee) {
      await this.auditService.log({ actorId: null, action: 'PASSWORD_RESET_OTP_FAILED', entityType: 'auth' });
      throw new BadRequestException('Invalid or expired code.');
    }

    const { data, error } = await this.supabaseService
      .getClient()
      .from('password_reset_otps')
      .select('id, otp_hash, expires_at, consumed_at')
      .eq('employee_id', employee.id)
      .is('consumed_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) {
      await this.auditService.log({ actorId: employee.id, action: 'PASSWORD_RESET_OTP_FAILED', entityType: 'auth', entityId: employee.id });
      throw new BadRequestException('Invalid or expired code.');
    }

    if (new Date(data.expires_at).getTime() < Date.now()) {
      await this.auditService.log({ actorId: employee.id, action: 'PASSWORD_RESET_OTP_FAILED', entityType: 'auth', entityId: employee.id });
      throw new BadRequestException('Invalid or expired code.');
    }
    const matches = await bcrypt.compare(otp, data.otp_hash);
    if (!matches) {
      await this.auditService.log({ actorId: employee.id, action: 'PASSWORD_RESET_OTP_FAILED', entityType: 'auth', entityId: employee.id });
      throw new BadRequestException('Invalid or expired code.');
    }

    await this.supabaseService
      .getClient()
      .from('password_reset_otps')
      .update({ consumed_at: new Date().toISOString() })
      .eq('id', data.id);

    const resetToken = await this.jwtService.signAsync(
      { sub: employee.id, purpose: RESET_TOKEN_PURPOSE },
      { secret: this.configService.getOrThrow<string>('RESET_TOKEN_SECRET'), expiresIn: RESET_TOKEN_TTL },
    );
    await this.auditService.log({
      actorId: employee.id,
      action: 'PASSWORD_RESET_OTP_VERIFIED',
      entityType: 'auth',
      entityId: employee.id,
    });
    return { resetToken };
  }

  async resetPassword(resetToken: string, newPassword: string) {
    let payload: { sub: string; purpose: string };
    try {
      payload = await this.jwtService.verifyAsync(resetToken, {
        secret: this.configService.getOrThrow<string>('RESET_TOKEN_SECRET'),
      });
    } catch {
      throw new BadRequestException('Invalid or expired reset session.');
    }
    if (payload.purpose !== RESET_TOKEN_PURPOSE) {
      throw new BadRequestException('Invalid or expired reset session.');
    }

    const { data: employee, error: findError } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('id, auth_user_id')
      .eq('id', payload.sub)
      .single();
    if (findError || !employee) throw new BadRequestException('Invalid or expired reset session.');

    const { error } = await this.supabaseService.getClient().auth.admin.updateUserById(employee.auth_user_id, {
      password: newPassword,
    });
    if (error) throw new BadRequestException(error.message);

    await this.auditService.log({
      actorId: employee.id,
      action: 'PASSWORD_RESET',
      entityType: 'auth',
      entityId: employee.id,
    });

    return { message: 'Password updated.' };
  }

  async logout(accessToken: string, actorId: string, context: { ipAddress: string | null; userAgent: string | null }) {
    try {
      await this.supabaseService.getClient().auth.admin.signOut(accessToken, 'global');
    } catch {
      // Token may already be expired/invalid — logout is best-effort either way.
    }
    await this.auditService.log({
      actorId,
      action: 'LOGOUT',
      entityType: 'auth',
      entityId: actorId,
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
    });
    return { message: 'Logged out.' };
  }

  /** `actorId` is null when the employee ID didn't resolve, so the attempt is visible only in
   * the system-wide trail and cannot be attributed to an employee's personal activity feed. */
  private async logLoginFailure(
    actorId: string | null,
    context: { ipAddress: string | null; userAgent: string | null },
    details: Record<string, unknown>,
  ) {
    await this.auditService.log({
      actorId,
      action: 'LOGIN_FAILED',
      entityType: 'auth',
      entityId: actorId,
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
      after: details,
    });
  }

  /** Upserts a device row for Profile > Manage Devices, keyed on the browser+OS
   * signature (there's no real device fingerprinting, only a friendly name derived
   * from the user-agent) — matches the previous login's row by name if there is one,
   * otherwise creates a new row. Deliberately lives here rather than importing a
   * Devices module, since that module already needs AuthModule for its own guards
   * and this avoids a circular module dependency for ~10 lines of logic. */
  private async recordDeviceLogin(employeeId: string, userAgent: string | null) {
    const client = this.supabaseService.getClient();
    const name = describeUserAgent(userAgent);
    const now = new Date().toISOString();

    await client.from('devices').update({ is_current: false }).eq('employee_id', employeeId);

    const { data: existing } = await client
      .from('devices')
      .select('id')
      .eq('employee_id', employeeId)
      .eq('name', name)
      .maybeSingle();

    if (existing) {
      await client.from('devices').update({ last_active: now, is_current: true }).eq('id', existing.id);
    } else {
      await client
        .from('devices')
        .insert({ employee_id: employeeId, name, device_type: null, last_active: now, is_current: true, trusted: true });
    }
  }

  private async listEmployeeIdsByType(employmentType: 'PERMANENT' | 'COS') {
    const pattern = employmentType === 'COS' ? 'VMMC-COS-%' : 'VMMC-%';
    const { data } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('employee_id')
      .like('employee_id', pattern);

    return (data ?? []).map((row) => row.employee_id).filter(Boolean) as string[];
  }

  private async findEmployeeByEmployeeId(employeeId: string): Promise<EmployeeRow | null> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('id, auth_user_id, employee_id, full_name, job_title, email, phone, role, department_id, must_change_password, employment_status')
      .eq('employee_id', normalizeEmployeeId(employeeId))
      .maybeSingle();
    // An unreachable database used to look like "no such employee" and so like a wrong ID or password.
    if (error) {
      this.logger.error(`Could not look up an employee for sign-in: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    return data as EmployeeRow | null;
  }

  private async findEmployeeByContact(contact: string): Promise<EmployeeRow | null> {
    const trimmed = contact.trim();
    const columns = 'id, auth_user_id, employee_id, full_name, job_title, email, phone, role, department_id';

    if (trimmed.includes('@')) {
      const { data } = await this.supabaseService
        .getClient()
        .from('employees')
        .select(columns)
        .eq('email', trimmed)
        .maybeSingle();
      return data as EmployeeRow | null;
    }

    // PH mobile numbers may be typed locally (09XXXXXXXXX) or stored internationally
    // (+639XXXXXXXX) — match on the last 10 significant digits either way.
    const last10 = trimmed.replace(/\D/g, '').slice(-10);
    const { data } = await this.supabaseService
      .getClient()
      .from('employees')
      .select(columns)
      .like('phone', `%${last10}`)
      .maybeSingle();
    return data as EmployeeRow | null;
  }

  private toPublicUser(employee: EmployeeRow) {
    return {
      id: employee.id,
      employeeId: employee.employee_id,
      fullName: employee.full_name,
      jobTitle: employee.job_title,
      email: employee.email,
      role: employee.role,
      departmentId: employee.department_id,
    };
  }
}
