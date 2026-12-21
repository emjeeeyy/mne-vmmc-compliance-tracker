import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { SupabaseService } from '../supabase/supabase.service';

export const TWO_FACTOR_REQUIRED_MESSAGE = 'Two-factor authentication is required for every account and cannot be turned off.';

@Injectable()
export class SecurityService {
  constructor(private readonly supabaseService: SupabaseService) {}

  async updatePassword(currentUser: EmployeeContext, currentPassword: string, newPassword: string) {
    const client = this.supabaseService.getClient();

    const { error: verifyError } = await this.supabaseService.signInWithPassword(currentUser.authUserId, currentUser.email, currentPassword);
    if (verifyError) throw new UnauthorizedException('Current password is incorrect.');

    const { error } = await client.auth.admin.updateUserById(currentUser.authUserId, { password: newPassword });
    if (error) throw new BadRequestException(error.message);
    return { message: 'Password updated.' };
  }

  /** Two-factor sign-in is required for every account (team decision, 6 December 2026; the paper's NFR-1), so it cannot be
   * switched off. Asking for it "on" is accepted and changes nothing, because it already is. The route stays only so an older
   * frontend, which still draws a switch, gets a clear answer; remove it once both sides are deployed. */
  updateTwoFactor(enabled: boolean) {
    if (!enabled) throw new BadRequestException(TWO_FACTOR_REQUIRED_MESSAGE);
    return { twoFactorEnabled: true };
  }
}
