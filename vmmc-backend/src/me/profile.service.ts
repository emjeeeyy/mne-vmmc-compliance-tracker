import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { SupabaseService } from '../supabase/supabase.service';
import { UpdatePrivacySettingsDto } from './dto/update-privacy-settings.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

const EMAIL_IN_USE = 'That email address is already used by another account.';

/** Supabase Auth reports a taken address as `email_exists` (older versions only in the message). */
function isEmailTaken(error: { code?: string; message?: string }): boolean {
  return error.code === 'email_exists' || /already (been )?registered|already exists/i.test(error.message ?? '');
}

@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(private readonly supabaseService: SupabaseService) {}

  /**
   * The signed-in person as the guard already knows them, plus the name and code of their own section.
   *
   * Why here: the account menu, the Profile page and the upload form show the section, and the session only carries the
   * department's id. Upload and Profile used to take it from the dashboard, so the activity log said "Accessed Home
   * Dashboard" to someone who had opened neither.
   * `GET /departments` is for unit heads and administrators, so a staff member could not look the name up themselves; this
   * reads exactly one row, their own department's. A failed lookup is a missing name, never a failed request (the menu simply
   * leaves that line out), and an older frontend ignores the extra field.
   */
  async getProfile(currentUser: EmployeeContext) {
    if (!currentUser.departmentId) return { ...currentUser, departmentName: null, departmentCode: null };
    const { data, error } = await this.supabaseService
      .getClient()
      .from('departments')
      .select('name, code')
      .eq('id', currentUser.departmentId)
      .maybeSingle<{ name: string | null; code: string | null }>();
    if (error) this.logger.warn(`Could not read the department name for the account menu: ${error.message}`);
    const section = error ? null : data;
    return { ...currentUser, departmentName: section?.name ?? null, departmentCode: section?.code ?? null };
  }

  /**
   * Saves the person's own name, email and phone.
   *
   * An email change touches TWO places that must stay equal: `employees.email` (where the 2FA code and reminders go) and
   * the Supabase Auth account (what sign-in uses). Saving only the first one locked people out: the right password no
   * longer matched any Auth account (confirmed live on 3 December 2026, then fixed here). So the Auth account is changed
   * first, then the profile row; if the row then fails, the Auth change is undone, so a failure never leaves the two
   * disagreeing. A taken address is refused up front with a plain message.
   */
  async updateProfile(currentUser: EmployeeContext, dto: UpdateProfileDto) {
    // Stored trimmed and lower-case: Supabase Auth lower-cases addresses, and the signup lookup compares lower-case input.
    const newEmail = dto.email !== undefined ? dto.email.trim().toLowerCase() : undefined;
    const patch = {
      ...(dto.fullName !== undefined && { full_name: dto.fullName }),
      ...(newEmail !== undefined && { email: newEmail }),
      ...(dto.phone !== undefined && { phone: dto.phone }),
    };
    if (Object.keys(patch).length === 0) return { message: 'Nothing to update.' };

    const client = this.supabaseService.getClient();
    // The screen sends the email on every save, so most saves leave it unchanged and must not touch the Auth account.
    const emailChanged = newEmail !== undefined && newEmail !== currentUser.email.trim().toLowerCase();
    let previousAuthEmail: string | null = null;

    if (emailChanged) {
      // Our own check first, so "already used" never depends on how Supabase words its refusal (found 5 Dec 2026: a taken
      // address got the generic retry message because Auth's error was not the shape isEmailTaken expected). Every sign-in
      // account belongs to an employee, so the employees table is the authority. ilike so an old mixed-case row still counts;
      // the pattern characters in an address (the underscore is common) are escaped so they match literally.
      const { data: holder, error: holderError } = await client
        .from('employees')
        .select('id')
        .ilike('email', newEmail.replace(/[\\%_]/g, '\\$&'))
        .neq('id', currentUser.id)
        .limit(1);
      if (holderError) throw new BadRequestException('Could not update the email address. Please try again.');
      if (holder && holder.length > 0) throw new BadRequestException(EMAIL_IN_USE);

      previousAuthEmail = await this.supabaseService.getSignInEmail(currentUser.authUserId, currentUser.email);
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
        throw new BadRequestException(isEmailTaken(authError) ? EMAIL_IN_USE : 'Could not update the email address. Please try again.');
      }
    }

    const { data, error } = await client
      .from('employees')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', currentUser.id)
      .select('id, employee_id, full_name, job_title, email, phone, role, department_id')
      .single();
    if (error) {
      if (emailChanged && previousAuthEmail) await this.restoreAuthEmail(currentUser.authUserId, previousAuthEmail);
      // The only unique column this update can hit is the email: an employee without an account can already hold it.
      throw new BadRequestException(emailChanged && error.code === '23505' ? EMAIL_IN_USE : error.message);
    }
    return data;
  }

  /** Puts the sign-in account back after a failed profile save. A failure here is logged (by account id, never the
   * address) and not thrown: the original error is the one the person needs to see. */
  private async restoreAuthEmail(authUserId: string, email: string) {
    const { error } = await this.supabaseService.getClient().auth.admin.updateUserById(authUserId, { email, email_confirm: true });
    if (error) this.logger.error(`Could not restore the sign-in email of account ${authUserId} after a failed profile save: ${error.message}`);
  }

  /** Depends on the `employees.privacy_settings` column added in the Phase 10 migration. */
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
