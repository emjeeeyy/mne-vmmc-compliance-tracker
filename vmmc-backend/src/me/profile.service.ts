import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { EmployeeContext } from '../auth/types/role';
import { EmailChannel } from '../notifications/channels/email.channel';
import { buildEmailChangedNoticeEmail, buildEmailChangeCodeEmail } from '../notifications/email-templates/email-change.template';
import { SupabaseService } from '../supabase/supabase.service';
import { ConfirmEmailChangeDto } from './dto/email-change.dto';
import { UpdatePrivacySettingsDto } from './dto/update-privacy-settings.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { codeMatches, EMAIL_CHANGE_TTL_MINUTES, issueEmailChange, maskEmail, openEmailChange } from './email-change';

const EMAIL_IN_USE = 'That email address is already used by another account.';
const EMAIL_UPDATE_FAILED = 'Could not update the email address. Please try again.';
const EMAIL_NEEDS_CODE = 'To change your email address, confirm the new one with the code we send to the new address.';
const EMAIL_CHANGE_EXPIRED = 'This confirmation has expired. Ask for a new code.';
const EMAIL_CHANGE_OUT_OF_DATE = 'This request is out of date. Ask for a new code.';
const EMAIL_CHANGE_BAD_CODE = 'That code is not right. Check the email and try again.';
const EMAIL_NOT_SENT = 'We could not send the email just now. Check the address and try again in a moment.';

/** The columns a saved profile answers with (the same for a name or phone change and for a confirmed email change). */
const PROFILE_COLUMNS = 'id, employee_id, full_name, job_title, email, phone, role, department_id';

/** Supabase Auth reports a taken address as `email_exists` (older versions only in the message). */
function isEmailTaken(error: { code?: string; message?: string }): boolean {
  return error.code === 'email_exists' || /already (been )?registered|already exists/i.test(error.message ?? '');
}

@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly emailChannel: EmailChannel,
  ) {}

  /**
   * The signed-in person as the guard already knows them, plus their own mobile number and the name and code of their own
   * section.
   *
   * Why here: the account menu, the Profile page and the upload form show the section, and the session only carries the
   * department's id. Upload and Profile used to take it from the dashboard, so the activity log said "Accessed Home
   * Dashboard" to someone who had opened neither.
   * `GET /departments` is for unit heads and administrators, so a staff member could not look the name up themselves; this
   * reads exactly one row, their own department's. A failed lookup is a missing name, never a failed request (the menu simply
   * leaves that line out), and an older frontend ignores the extra field.
   *
   * The mobile number is read here too, because the guard does not load it (found 9 Dec 2026: this answer never carried it,
   * so the Profile screen always said "Not set" and its Mobile Number box was empty even for a person with a saved number,
   * who could therefore neither see nor remove it). A failed read gives null with a warning, never a failed request; the
   * screen sends a number only when the person changes it, so a missing read can never wipe a saved number.
   */
  async getProfile(currentUser: EmployeeContext) {
    const client = this.supabaseService.getClient();
    const [phoneRead, sectionRead] = await Promise.all([
      client.from('employees').select('phone').eq('id', currentUser.id).maybeSingle<{ phone: string | null }>(),
      currentUser.departmentId
        ? client.from('departments').select('name, code').eq('id', currentUser.departmentId).maybeSingle<{ name: string | null; code: string | null }>()
        : null,
    ]);
    if (phoneRead.error) this.logger.warn(`Could not read the mobile number for the profile: ${phoneRead.error.message}`);
    if (sectionRead?.error) this.logger.warn(`Could not read the department name for the account menu: ${sectionRead.error.message}`);
    const section = sectionRead?.error ? null : sectionRead?.data;
    return {
      ...currentUser,
      phone: phoneRead.error ? null : (phoneRead.data?.phone ?? null),
      departmentName: section?.name ?? null,
      departmentCode: section?.code ?? null,
    };
  }

  /**
   * Saves the person's own name and mobile number.
   *
   * The email address is NOT changed here any more (9 Dec 2026): it is where every 2FA code goes, so a mistyped one locked
   * the person out. It changes only through requestEmailChange + confirmEmailChange, which prove the new inbox with a code.
   * An older screen sends the unchanged address on every save, so the same address is simply ignored; a different one is
   * refused, so this route cannot be a way around the code.
   */
  async updateProfile(currentUser: EmployeeContext, dto: UpdateProfileDto) {
    if (dto.email !== undefined && dto.email.trim().toLowerCase() !== currentUser.email.trim().toLowerCase()) {
      throw new BadRequestException(EMAIL_NEEDS_CODE);
    }
    const patch = {
      ...(dto.fullName !== undefined && { full_name: dto.fullName }),
      ...(dto.phone !== undefined && { phone: dto.phone }),
    };
    if (Object.keys(patch).length === 0) return { message: 'Nothing to update.' };

    const { data, error } = await this.supabaseService
      .getClient()
      .from('employees')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', currentUser.id)
      .select(PROFILE_COLUMNS)
      .single();
    if (error) throw new BadRequestException(error.message);
    return data;
  }

  /**
   * Step 1 of changing the sign-in email: email a code to the NEW address. Nothing is changed yet.
   *
   * A taken address is refused here, before any email is sent. The reply carries a signed pass for step 2 (see email-change.ts).
   * The email names nobody, because the address is not proven and may belong to a stranger.
   */
  async requestEmailChange(currentUser: EmployeeContext, rawEmail: string) {
    const newEmail = rawEmail.trim().toLowerCase();
    const current = currentUser.email.trim().toLowerCase();
    if (newEmail === current) throw new BadRequestException('That is already your email address.');
    await this.assertAddressFree(currentUser.id, newEmail);

    const { code, token } = await issueEmailChange(this.jwtService, this.tokenSecret(), { employeeId: currentUser.id, from: current, to: newEmail });
    const mail = buildEmailChangeCodeEmail({ code, expiresMinutes: EMAIL_CHANGE_TTL_MINUTES, requestedAt: new Date() });
    // Awaited, unlike a sign-in code: the person is looking at this screen and must be told if it did not go.
    const sent = await this.emailChannel.send(newEmail, mail.subject, mail.text, mail.html);
    if (sent.status === 'FAILED') throw new ServiceUnavailableException(EMAIL_NOT_SENT);
    return { changeToken: token, expiresMinutes: EMAIL_CHANGE_TTL_MINUTES, sentTo: newEmail };
  }

  /**
   * Step 2: the pass from step 1 plus the code from the new inbox. Only then does the address change, and the OLD address
   * is told, so a change nobody meant to make is noticed.
   *
   * An email change touches TWO places that must stay equal: `employees.email` (where the 2FA code and reminders go) and
   * the Supabase Auth account (what sign-in uses). Saving only the first one locked people out: the right password no
   * longer matched any Auth account (confirmed live on 3 December 2026, then fixed here). So the Auth account is changed
   * first, then the profile row; if the row then fails, the Auth change is undone, so a failure never leaves the two
   * disagreeing. A taken address is refused with a plain message, again here, in case someone took it since step 1.
   */
  async confirmEmailChange(currentUser: EmployeeContext, dto: ConfirmEmailChangeDto) {
    const secret = this.tokenSecret();
    const pass = await openEmailChange(this.jwtService, secret, dto.changeToken);
    if (!pass || pass.employeeId !== currentUser.id) throw new BadRequestException(EMAIL_CHANGE_EXPIRED);
    // The pass remembers the address the account had when the code was sent, so a pass that has already been used (or
    // outlived another change) no longer matches and cannot be replayed.
    if (pass.from !== currentUser.email.trim().toLowerCase()) throw new BadRequestException(EMAIL_CHANGE_OUT_OF_DATE);
    if (!codeMatches(secret, pass, dto.code)) throw new BadRequestException(EMAIL_CHANGE_BAD_CODE);

    const saved = await this.applyEmailChange(currentUser, pass.to);

    const notice = buildEmailChangedNoticeEmail({ name: currentUser.fullName, newAddressMasked: maskEmail(pass.to), changedAt: new Date() });
    // Not awaited: the change has happened, and a slow mail connection must not hold the answer or turn it into an error.
    void Promise.resolve(this.emailChannel.send(currentUser.email, notice.subject, notice.text, notice.html)).catch((err: unknown) =>
      this.logger.warn(`Could not send the "your email was changed" notice for account ${currentUser.authUserId}: ${String(err)}`),
    );
    return saved;
  }

  private tokenSecret(): string {
    return this.configService.getOrThrow<string>('RESET_TOKEN_SECRET');
  }

  /**
   * Our own check first, so "already used" never depends on how Supabase words its refusal (found 5 Dec 2026: a taken
   * address got the generic retry message because Auth's error was not the shape isEmailTaken expected). Every sign-in
   * account belongs to an employee, so the employees table is the authority. ilike so an old mixed-case row still counts;
   * the pattern characters in an address (the underscore is common) are escaped so they match literally.
   */
  private async assertAddressFree(employeeId: string, newEmail: string) {
    const { data: holder, error } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('id')
      .ilike('email', newEmail.replace(/[\\%_]/g, '\\$&'))
      .neq('id', employeeId)
      .limit(1);
    if (error) throw new BadRequestException(EMAIL_UPDATE_FAILED);
    if (holder && holder.length > 0) throw new BadRequestException(EMAIL_IN_USE);
  }

  /** The sign-in account first, then the profile row, undoing the first if the second fails. `newEmail` is already trimmed and lower-case. */
  private async applyEmailChange(currentUser: EmployeeContext, newEmail: string) {
    const client = this.supabaseService.getClient();
    await this.assertAddressFree(currentUser.id, newEmail);

    const previousAuthEmail = await this.supabaseService.getSignInEmail(currentUser.authUserId, currentUser.email);
    const { error: authError } = await client.auth.admin.updateUserById(currentUser.authUserId, {
      email: newEmail,
      email_confirm: true,
    });
    if (authError) {
      // Record the real cause (status and code, and the message with any address blanked out) so a refusal that is not
      // "taken" can be diagnosed; the person only sees the plain message below.
      this.logger.warn(
        `Auth refused an email change: status ${authError.status ?? 'none'}, code ${authError.code ?? 'none'}, "${(authError.message ?? '').replace(/\S+@\S+/g, '[email]')}"`,
      );
      throw new BadRequestException(isEmailTaken(authError) ? EMAIL_IN_USE : EMAIL_UPDATE_FAILED);
    }

    const { data, error } = await client
      .from('employees')
      .update({ email: newEmail, updated_at: new Date().toISOString() })
      .eq('id', currentUser.id)
      .select(PROFILE_COLUMNS)
      .single();
    if (error) {
      if (previousAuthEmail) await this.restoreAuthEmail(currentUser.authUserId, previousAuthEmail);
      // The only unique column this update can hit is the email: an employee without an account can already hold it.
      throw new BadRequestException(error.code === '23505' ? EMAIL_IN_USE : error.message);
    }
    return data;
  }

  /** Puts the sign-in account back after a failed profile save. A failure here is logged (by account id, never the
   * address) and not thrown: the original error is the one the person needs to see. */
  private async restoreAuthEmail(authUserId: string, email: string) {
    const { error } = await this.supabaseService.getClient().auth.admin.updateUserById(authUserId, { email, email_confirm: true });
    if (error) this.logger.error(`Could not restore the sign-in email of account ${authUserId} after a failed profile save: ${error.message}`);
  }

  /** Depends on the `employees.privacy_settings` column added in the Phase 10 migration. No screen reads or writes these any more:
   * the switches were saved and never read by anything, and one promised encryption the system does not do, so the Profile page's
   * Data Privacy window was removed. The routes stay only so an older frontend does not get a 404; remove them and the column once
   * both sides are deployed and the adviser has agreed (PAPER_REQUIREMENTS §8). */
  async getPrivacySettings(currentUser: EmployeeContext) {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('privacy_settings')
      .eq('id', currentUser.id)
      .single();
    if (error) throw new BadRequestException(error.message);
    return data.privacy_settings ?? {};
  }

  async updatePrivacySettings(currentUser: EmployeeContext, dto: UpdatePrivacySettingsDto) {
    const current = await this.getPrivacySettings(currentUser);
    const merged = { ...current, ...dto };

    const { data, error } = await this.supabaseService
      .getClient()
      .from('employees')
      .update({ privacy_settings: merged })
      .eq('id', currentUser.id)
      .select('privacy_settings')
      .single();
    if (error) throw new BadRequestException(error.message);
    return data.privacy_settings;
  }

  /** Admin "Performance Overview" card — all-time counts of this admin's own review activity.
   * `approvalRate` replaces the old mock's "Uptime" stat: a system-availability metric never
   * had anything to do with one admin's personal performance, and this app has no real uptime
   * tracking to source it from anyway; approval rate is a real, derivable number that actually
   * belongs in a per-admin performance summary. */
  async getPerformanceStats(currentUser: EmployeeContext) {
    const client = this.supabaseService.getClient();

    const { count: reviews, error: reviewsError } = await client
      .from('documents')
      .select('id', { count: 'exact', head: true })
      .eq('reviewed_by', currentUser.id);
    if (reviewsError) throw new BadRequestException(reviewsError.message);

    const { count: approvals, error: approvalsError } = await client
      .from('documents')
      .select('id', { count: 'exact', head: true })
      .eq('reviewed_by', currentUser.id)
      .eq('review_status', 'APPROVED');
    if (approvalsError) throw new BadRequestException(approvalsError.message);

    const reviewCount = reviews ?? 0;
    const approvalCount = approvals ?? 0;
    return {
      reviews: reviewCount,
      approvals: approvalCount,
      approvalRate: reviewCount > 0 ? Math.round((approvalCount / reviewCount) * 100) : 0,
    };
  }
}
