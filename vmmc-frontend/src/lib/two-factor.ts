/** Two-factor sign-in is required for every account (team decision, 6 December 2026; the paper's NFR-1 and FR-1.1), so
 * nothing on the Profile screen can switch it. This is the wording the screen uses to say so. */

/** How long an emailed sign-in code works. Keep equal to the backend's LOGIN_OTP_TTL_MINUTES (auth.service.ts). */
export const LOGIN_CODE_MINUTES = 10

/** The status shown on the row or badge where a switch used to be. */
export const TWO_FACTOR_STATUS = 'Required'

/** The sentence under the heading. `email` is the person's own address, which is where the code goes; an empty or blank
 * value (the profile has not loaded yet) falls back to words that are still true instead of a blank. */
export function twoFactorExplanation(email: string): string {
  const where = email.trim() || 'your account email'
  return `Every sign-in asks for a 6-digit code emailed to ${where}. The code expires after ${LOGIN_CODE_MINUTES} minutes. This protects staff health records, so it cannot be turned off.`
}
