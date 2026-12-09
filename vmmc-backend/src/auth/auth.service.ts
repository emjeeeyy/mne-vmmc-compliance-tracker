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
import { getNextEmployeeId, normalizeEmployeeId } from '../common/assert-access';
import { describeUserAgent } from '../common/describe-user-agent';
import { INACTIVE_ACCOUNT_MESSAGE, isActiveEmployee } from '../common/employment-status';
import { EmailChannel } from '../notifications/channels/email.channel';
import { buildLoginOtpEmail } from '../notifications/email-templates/login-otp.template';
import { buildOtpEmail } from '../notifications/email-templates/otp.template';
import { buildAccountReadyEmail, buildAlreadyRegisteredEmail, buildJoinCodeEmail, buildSignupCodeEmail } from '../notifications/email-templates/signup.template';
import { SupabaseService } from '../supabase/supabase.service';
import { decideLoginOtpIssue, LOGIN_OTP_ISSUE_WINDOW_MS } from './login-otp-limits';
import { openPendingToken, sealPendingToken } from './pending-session-seal';
import { Role } from './types/role';
import { likeLiteral } from '../common/like-literal';
import { manilaYear, todayInManila } from '../common/manila-date';
import { readSignupForm, type SignupRequestForm } from './signup-request-form';

const OTP_TTL_MINUTES = 10;
const LOGIN_OTP_TTL_MINUTES = 10;
const LOGIN_OTP_MAX_ATTEMPTS = 5;
/** Wrong tries one forgotten-password code allows, the same five as the sign-in and sign-up codes. */
const RESET_OTP_MAX_ATTEMPTS = 5;
const RESET_BAD_CODE = 'Invalid or expired code.';
/** Shown when the session kept for the code step cannot be opened (a secret changed, or a row left from before it was sealed). */
const SIGN_IN_TIMED_OUT = 'Your sign-in timed out. Please sign in again.';
const RESET_REQUEST_ANSWER = 'If that account exists, a code has been sent.';
/** Shown when the database could not be reached. It used to surface as "Invalid Employee ID or password" or "Invalid or
 * expired code", which sent people off retyping something that was right. */
const SERVICE_UNAVAILABLE_MESSAGE = 'The service is temporarily unavailable. Please try again in a moment.';
const RESET_TOKEN_TTL = '5m';
const RESET_TOKEN_PURPOSE = 'password_reset';
/** The password every sign-up used to get. Refused as a new one, because it is written in this repository. */
const OLD_SHARED_PASSWORD = 'password123';
const SIGNUP_OTP_TTL_MINUTES = 10;
const SIGNUP_TOKEN_TTL = '10m';
const SIGNUP_TOKEN_PURPOSE = 'signup';
/** One answer to every request for a sign-up code, so the page never says who is on the staff list. */
const SIGNUP_CODE_SENT = 'Check that email for a message from us. Nothing arrived? Check the address, or contact the administrator.';
/** Codes to addresses that are not on the staff list, per day, all of them together. Anyone can type any address, and the
 * mail service's daily allowance is the one sign-in codes come out of. */
const STRANGER_CODES_PER_DAY = 30;
const JOIN_TOKEN_TTL = '30m';
const JOIN_TOKEN_PURPOSE = 'signup_request';
const REQUEST_SENT = 'Your request was sent. We will email you when an administrator has decided.';
const REQUEST_ALREADY_WAITING = 'Your request is already waiting for an administrator.';
const SIGNUP_BAD_CODE = 'That code is not right, or it has expired. Check it, or ask for a new one.';
const SIGNUP_TIMED_OUT = 'Your sign-up has timed out. Please start again.';

type EmploymentType = 'PERMANENT' | 'COS';
type SignupEmployeeRow = Pick<EmployeeRow, 'id' | 'auth_user_id' | 'employee_id' | 'full_name' | 'email' | 'employment_status'>;

/** Which kind of VMMC Employee ID this is, or null when it is not in either form. */
function employeeIdType(employeeId: string | null | undefined): EmploymentType | null {
  const id = employeeId?.trim() ?? '';
  if (/^VMMC-COS-\d{2}-\d{4}$/i.test(id)) return 'COS';
  return /^VMMC-\d{2}-\d{4}$/i.test(id) ? 'PERMANENT' : null;
}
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
  department_id: string | null;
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

  /** Codes live ten minutes, so a row older than a day can never be used again; the sign-in ones also hold a session. Run when
   * a new code is made, so no schedule is needed. Best effort: a failure is logged and never stops the code being sent. */
  private async purgeOldCodes(table: 'login_otps' | 'password_reset_otps' | 'signup_otps') {
    const dayAgo = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    const { error } = await this.supabaseService.getClient().from(table).delete().lt('created_at', dayAgo);
    if (error) this.logger.warn(`Could not clear old rows from ${table}: ${error.message}`);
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
    await this.purgeOldCodes('login_otps');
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
      // Sealed, not plain (pending-session-seal.ts): a copy of this table is not a set of working sessions.
      access_token: sealPendingToken(session.access_token, this.configService.getOrThrow<string>('RESET_TOKEN_SECRET'), employee.id),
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

    // The try is counted BEFORE the code is checked, and only if nobody else has counted one since this row was read. Counting
    // after the check let a burst of guesses sent together each read "no tries so far" and each be checked; now exactly one of
    // them wins, and the others are refused without being checked.
    if (!(await this.claimCodeTry('login_otps', data.id, data.attempt_count, 'sign-in code'))) {
      await this.logLoginFailure(employee.id, context, { employeeId, reason: 'login_otp_try_lost' });
      throw new BadRequestException('Invalid or expired code.');
    }

    const matches = await bcrypt.compare(otp, data.otp_hash);
    if (!matches) {
      // The fifth wrong try locks the code for good, so the session waiting behind it is dropped with it.
      if (data.attempt_count + 1 >= LOGIN_OTP_MAX_ATTEMPTS) {
        await this.supabaseService.getClient().from('login_otps').update({ access_token: '' }).eq('id', data.id);
      }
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

    // Used up either way: a code opens one sign-in, and the session waiting behind it is blanked as it is handed over.
    await this.supabaseService
      .getClient()
      .from('login_otps')
      .update({ consumed_at: new Date().toISOString(), access_token: '' })
      .eq('id', data.id);

    const accessToken = openPendingToken(data.access_token, this.configService.getOrThrow<string>('RESET_TOKEN_SECRET'), employee.id);
    if (!accessToken) throw new BadRequestException(SIGN_IN_TIMED_OUT);

    return this.finishLogin(employee, { access_token: accessToken, expires_at: data.token_expires_at }, context);
  }

  /** Step 1 of 3: send a code to an address on the staff list. Every request is answered the same way. */
  async signup(email: string, privacyAcknowledged: boolean) {
    if (!privacyAcknowledged) {
      throw new BadRequestException('Please acknowledge the Privacy Notice before creating an account.');
    }
    const address = email.trim().toLowerCase();
    if (!address || !address.includes('@')) {
      throw new BadRequestException('Please enter a valid email address.');
    }

    const employee = await this.findEmployeeForSignup(address);
    await this.auditService.log({
      actorId: employee?.id ?? null,
      action: 'SIGNUP_REQUESTED',
      entityType: 'auth',
      entityId: employee?.id ?? null,
    });
    if (!employee) await this.sendJoinCode(address);
    else if (isActiveEmployee(employee.employment_status)) await this.sendSignupMessage(employee);
    return { message: SIGNUP_CODE_SENT };
  }

  /** The code for an address that is not on the staff list, which lets its owner ask to be added. */
  private async sendJoinCode(address: string) {
    const client = this.supabaseService.getClient();
    const dayAgo = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    // These rows hold the address of someone who may never join, so they are not kept past the day they count for.
    await this.purgeOldCodes('signup_otps');

    const { data, error: readError } = await client
      .from('signup_otps')
      .select('email, created_at, expires_at, consumed_at, attempt_count')
      .is('employee_id', null)
      .gte('created_at', dayAgo);
    if (readError) {
      this.logger.error(`Could not read recent sign-up codes: ${readError.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    const today = data ?? [];
    if (today.length >= STRANGER_CODES_PER_DAY) {
      this.logger.warn(`No more sign-up codes today for addresses that are not on the staff list (${STRANGER_CODES_PER_DAY} sent).`);
      return;
    }
    if (decideLoginOtpIssue(today.filter((row) => row.email === address), LOGIN_OTP_MAX_ATTEMPTS) !== 'issue') return;

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const { error } = await client.from('signup_otps').insert({
      email: address,
      otp_hash: await bcrypt.hash(code, 10),
      expires_at: new Date(Date.now() + SIGNUP_OTP_TTL_MINUTES * 60_000).toISOString(),
    });
    if (error) {
      this.logger.error(`Could not store a sign-up code: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    const message = buildJoinCodeEmail({ code, expiresMinutes: SIGNUP_OTP_TTL_MINUTES, requestedAt: new Date() });
    void this.emailChannel.send(address, message.subject, message.text, message.html);
  }

  /** Emails the sign-up code, or "you already have an account". Held back silently by the same rules as sign-in codes: saying
   * "too many" would tell a stranger that the address is on the list. */
  private async sendSignupMessage(employee: SignupEmployeeRow) {
    const client = this.supabaseService.getClient();
    await this.purgeOldCodes('signup_otps');
    const since = new Date(Date.now() - LOGIN_OTP_ISSUE_WINDOW_MS).toISOString();
    const { data: recent, error: recentError } = await client
      .from('signup_otps')
      .select('created_at, expires_at, consumed_at, attempt_count')
      .eq('employee_id', employee.id)
      .gte('created_at', since);
    if (recentError) {
      this.logger.error(`Could not read recent sign-up codes: ${recentError.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    if (decideLoginOtpIssue(recent ?? [], LOGIN_OTP_MAX_ATTEMPTS) !== 'issue') return;

    // A row is kept even for someone who already has an account (their code is never sent), so that email is limited too.
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const { error } = await client.from('signup_otps').insert({
      employee_id: employee.id,
      otp_hash: await bcrypt.hash(code, 10),
      expires_at: new Date(Date.now() + SIGNUP_OTP_TTL_MINUTES * 60_000).toISOString(),
    });
    if (error) {
      this.logger.error(`Could not store a sign-up code: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }

    const message = employee.auth_user_id
      ? buildAlreadyRegisteredEmail({ name: employee.full_name, employeeId: employee.employee_id })
      : buildSignupCodeEmail({ name: employee.full_name, code, expiresMinutes: SIGNUP_OTP_TTL_MINUTES, requestedAt: new Date() });
    // Not awaited, as for sign-in codes: a slow mail connection must not hold the request.
    void this.emailChannel.send(employee.email, message.subject, message.text, message.html);
  }

  /** Step 2 of 3: the code proves the person reads that inbox. Gives a short-lived pass: for choosing a password if they are
   * on the staff list, for sending their details if they are not. */
  async verifySignupCode(email: string, otp: string, employmentType: EmploymentType) {
    const address = email.trim().toLowerCase();
    const employee = await this.findEmployeeForSignup(address);
    // One answer for every failure, so nothing here says whether the address is on the list.
    const refuse = async () => {
      await this.auditService.log({
        actorId: employee?.id ?? null,
        action: 'SIGNUP_CODE_FAILED',
        entityType: 'auth',
        entityId: employee?.id ?? null,
      });
      return new BadRequestException(SIGNUP_BAD_CODE);
    };
    if (employee && (employee.auth_user_id || !isActiveEmployee(employee.employment_status))) throw await refuse();
    const used = await this.useSignupCode(employee ? { employeeId: employee.id } : { email: address }, otp);
    if (!used) throw await refuse();
    if (!employee) return this.passToAskToJoin(address, employmentType);

    const signupToken = await this.jwtService.signAsync(
      { sub: employee.id, purpose: SIGNUP_TOKEN_PURPOSE, type: employmentType },
      { secret: this.configService.getOrThrow<string>('RESET_TOKEN_SECRET'), expiresIn: SIGNUP_TOKEN_TTL },
    );
    const recordType = employeeIdType(employee.employee_id);
    return {
      signupToken,
      employeeId: recordType ? employee.employee_id.trim().toUpperCase() : null,
      recordType,
      typeMatches: !recordType || recordType === employmentType,
    };
  }

  /** Checks the newest unused code for this person or address and uses it up. False when it is wrong, old or locked. */
  private async useSignupCode(owner: { employeeId: string } | { email: string }, otp: string): Promise<boolean> {
    const client = this.supabaseService.getClient();
    const codes = client.from('signup_otps').select('id, otp_hash, expires_at, attempt_count');
    const { data, error } = await ('employeeId' in owner
      ? codes.eq('employee_id', owner.employeeId)
      : codes.is('employee_id', null).eq('email', owner.email)
    )
      .is('consumed_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      this.logger.error(`Could not read the sign-up code: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    if (!data || new Date(data.expires_at).getTime() < Date.now() || data.attempt_count >= LOGIN_OTP_MAX_ATTEMPTS) return false;
    // Counted before it is checked, as for the sign-in code: a burst of guesses sent together cannot each be checked.
    if (!(await this.claimCodeTry('signup_otps', data.id, data.attempt_count, 'sign-up code'))) return false;
    if (!(await bcrypt.compare(otp, data.otp_hash))) return false;
    await client.from('signup_otps').update({ consumed_at: new Date().toISOString() }).eq('id', data.id);
    return true;
  }

  /**
   * Counts one try against a code row, but only if no other request has counted one since `seen` (the count that was read) was
   * read. False means another request got there first: the caller refuses WITHOUT checking the code. A database failure is
   * "unavailable", not a wrong code, and counts for nothing. Used by all three kinds of code (sign-in, sign-up, forgotten password).
   */
  private async claimCodeTry(table: 'login_otps' | 'signup_otps' | 'password_reset_otps', id: string, seen: number, what: string): Promise<boolean> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from(table)
      .update({ attempt_count: seen + 1 })
      .eq('id', id)
      .eq('attempt_count', seen)
      .select('id');
    if (error) {
      this.logger.error(`Could not record a ${what} try: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    return !!data?.length;
  }

  /** For a proved address that is not on the list: a pass to send details, unless a request from it is already waiting. */
  private async passToAskToJoin(address: string, employmentType: EmploymentType) {
    const { data: waiting, error } = await this.supabaseService
      .getClient()
      .from('signup_requests')
      .select('id')
      .eq('email', address)
      .eq('status', 'PENDING')
      .maybeSingle();
    if (error) {
      this.logger.error(`Could not read the sign-up requests: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    if (waiting) return { waiting: true as const };

    const requestToken = await this.jwtService.signAsync(
      { purpose: JOIN_TOKEN_PURPOSE, email: address, type: employmentType },
      { secret: this.configService.getOrThrow<string>('RESET_TOKEN_SECRET'), expiresIn: JOIN_TOKEN_TTL },
    );
    return { notOnList: true as const, requestToken, departments: await this.listDepartments() };
  }

  /** Someone not on the staff list sends their details. Nobody is added until an administrator accepts. */
  async requestToJoin(requestToken: string, form: SignupRequestForm) {
    let payload: { purpose: string; email: string; type: EmploymentType };
    try {
      payload = await this.jwtService.verifyAsync(requestToken, {
        secret: this.configService.getOrThrow<string>('RESET_TOKEN_SECRET'),
      });
    } catch {
      throw new BadRequestException(SIGNUP_TIMED_OUT);
    }
    if (payload.purpose !== JOIN_TOKEN_PURPOSE) throw new BadRequestException(SIGNUP_TIMED_OUT);
    if (await this.findEmployeeForSignup(payload.email)) {
      throw new BadRequestException('That email is now on the staff list. Start again to create your account.');
    }

    const departments = await this.listDepartments();
    const details = readSignupForm(form, new Set(departments.map((d) => d.id)), todayInManila());
    const { error } = await this.supabaseService
      .getClient()
      .from('signup_requests')
      .insert({ email: payload.email, employment_type: payload.type, ...details });
    if (error?.code === '23505') return { message: REQUEST_ALREADY_WAITING };
    if (error) {
      this.logger.error(`Could not store a sign-up request: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    await this.auditService.log({ actorId: null, action: 'SIGNUP_ACCESS_REQUESTED', entityType: 'auth' });
    return { message: REQUEST_SENT };
  }

  /** The departments someone asking to join may choose. */
  private async listDepartments(): Promise<{ id: string; name: string }[]> {
    const { data, error } = await this.supabaseService.getClient().from('departments').select('id, name').order('name');
    if (error) {
      this.logger.error(`Could not read the departments: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    return (data ?? []).map(({ id, name }) => ({ id, name }));
  }

  /** Step 3 of 3: make the account with the password the person chose. */
  async completeSignup(signupToken: string, password: string) {
    let payload: { sub: string; purpose: string; type: EmploymentType };
    try {
      payload = await this.jwtService.verifyAsync(signupToken, {
        secret: this.configService.getOrThrow<string>('RESET_TOKEN_SECRET'),
      });
    } catch {
      throw new BadRequestException(SIGNUP_TIMED_OUT);
    }
    if (payload.purpose !== SIGNUP_TOKEN_PURPOSE) throw new BadRequestException(SIGNUP_TIMED_OUT);
    if (password === OLD_SHARED_PASSWORD) throw new BadRequestException('Please choose a different password.');

    const client = this.supabaseService.getClient();
    const { data, error: findError } = await client
      .from('employees')
      .select('id, auth_user_id, employee_id, full_name, email, employment_status')
      .eq('id', payload.sub)
      .maybeSingle();
    if (findError) {
      this.logger.error(`Could not look up an employee for sign-up: ${findError.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    const employee = data as SignupEmployeeRow | null;
    if (!employee) throw new BadRequestException(SIGNUP_TIMED_OUT);
    if (employee.auth_user_id) throw new BadRequestException('You already have an account. Please log in.');
    if (!isActiveEmployee(employee.employment_status)) throw new ForbiddenException(INACTIVE_ACCOUNT_MESSAGE);

    // A record that already has a VMMC ID keeps it, whatever was chosen: the choice alone never replaces an ID.
    const recordType = employeeIdType(employee.employee_id);
    const employeeId = recordType
      ? employee.employee_id.trim().toUpperCase()
      : getNextEmployeeId(payload.type, await this.listEmployeeIdsByType(payload.type), manilaYear());

    const { data: created, error: createError } = await client.auth.admin.createUser({
      email: employee.email,
      password,
      email_confirm: true,
      user_metadata: { employee_id: employeeId },
    });
    if (createError || !created?.user) throw new BadRequestException(createError?.message ?? 'Unable to create the account.');

    const { error: linkError } = await client
      .from('employees')
      .update({ employee_id: employeeId, auth_user_id: created.user.id, must_change_password: false })
      .eq('id', employee.id);
    if (linkError) throw new BadRequestException(linkError.message);

    await this.auditService.log({
      actorId: employee.id,
      action: 'ACCOUNT_CREATED',
      entityType: 'auth',
      entityId: employee.id,
      ...(recordType && recordType !== payload.type ? { after: { chosenType: payload.type, recordType } } : {}),
    });
    const ready = buildAccountReadyEmail({ name: employee.full_name, employeeId });
    void this.emailChannel.send(employee.email, ready.subject, ready.text, ready.html);

    return { employeeId, message: 'Your account is ready.' };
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
    if (!employee) return { message: RESET_REQUEST_ANSWER };

    // How often a code may be sent (login-otp-limits.ts, the same rules as the sign-in code): a repeat of a request only just
    // answered is answered by the code already on its way, and an account that keeps asking without using any is held back.
    // Both end in the same answer as a sent code: this page must not say what the account has done, only that a code may come.
    const client = this.supabaseService.getClient();
    await this.purgeOldCodes('password_reset_otps');
    const since = new Date(Date.now() - LOGIN_OTP_ISSUE_WINDOW_MS).toISOString();
    const { data: recent, error: recentError } = await client
      .from('password_reset_otps')
      .select('created_at, expires_at, consumed_at, attempt_count')
      .eq('employee_id', employee.id)
      .gte('created_at', since);
    if (recentError) {
      this.logger.error(`Could not read recent password-reset codes: ${recentError.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    if (decideLoginOtpIssue(recent ?? [], RESET_OTP_MAX_ATTEMPTS) !== 'issue') return { message: RESET_REQUEST_ANSWER };

    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const otpHash = await bcrypt.hash(otp, 10);
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60_000).toISOString();

    const { error } = await client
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

    return { message: RESET_REQUEST_ANSWER };
  }

  async verifyOtp(contact: string, otp: string) {
    const refuse = async (employeeId: string | null): Promise<never> => {
      await this.auditService.log({
        actorId: employeeId,
        action: 'PASSWORD_RESET_OTP_FAILED',
        entityType: 'auth',
        ...(employeeId ? { entityId: employeeId } : {}),
      });
      // One message for an unknown account, an old code, a used-up code and a wrong one, so none shows who has an account.
      throw new BadRequestException(RESET_BAD_CODE);
    };

    const employee = await this.findEmployeeByContact(contact);
    if (!employee) return refuse(null);

    const client = this.supabaseService.getClient();
    const { data, error } = await client
      .from('password_reset_otps')
      .select('id, otp_hash, expires_at, attempt_count')
      .eq('employee_id', employee.id)
      .is('consumed_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    // A failed lookup is the database being unreachable, not a wrong code: say so, and do not count it as a try.
    if (error) {
      this.logger.error(`Could not read the password-reset code: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    if (!data || new Date(data.expires_at).getTime() < Date.now()) return refuse(employee.id);

    // Five wrong tries and the code is dead, even for the right answer: checked before the compare, so a locked code never
    // gives a verdict on what was typed.
    if (data.attempt_count >= RESET_OTP_MAX_ATTEMPTS) return refuse(employee.id);

    // The try is counted BEFORE the code is checked (and only if nobody else has counted one since this was read), so a burst of
    // guesses sent together cannot each be checked: exactly one wins, and the others are refused unchecked.
    if (!(await this.claimCodeTry('password_reset_otps', data.id, data.attempt_count, 'password-reset'))) return refuse(employee.id);

    if (!(await bcrypt.compare(otp, data.otp_hash))) return refuse(employee.id);

    await client.from('password_reset_otps').update({ consumed_at: new Date().toISOString() }).eq('id', data.id);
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
    if (!employee.auth_user_id) throw new BadRequestException('You do not have an account yet. Create one from the log in page.');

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

  private async findEmployeeForSignup(email: string): Promise<SignupEmployeeRow | null> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('id, auth_user_id, employee_id, full_name, email, employment_status')
      // Ignoring capitals: an address stored with one would otherwise read as "not on the list".
      .ilike('email', likeLiteral(email))
      .limit(1)
      .maybeSingle();
    if (error) {
      this.logger.error(`Could not look up an employee for sign-up: ${error.message}`);
      throw new ServiceUnavailableException(SERVICE_UNAVAILABLE_MESSAGE);
    }
    return data as SignupEmployeeRow | null;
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
