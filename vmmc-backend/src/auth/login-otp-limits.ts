/**
 * How often a sign-in (2FA) code may be issued for one account. Pure, so the rules are tested directly.
 *
 * Found on 4 December 2026 on a slow connection: the browser gave up on a slow login after 10 seconds and sent it again
 * by itself (twice), and every copy that reached the server created and emailed its own code. One click produced three
 * emails, only the newest worked, and the wrong ones used up the five tries. Two rules close that, and also stop anyone
 * who knows a password from flooding someone's inbox:
 *
 *  - REUSE: a code that is still valid and was issued under 30 seconds ago is the answer to this request too, so no second
 *    code is created or emailed (a repeat of the same login lands here).
 *  - BLOCK: after 5 codes that were never used within 15 minutes, no more are issued until some of them age out.
 *    Codes that WERE used (a successful sign-in) never count, so signing in and out repeatedly is not penalised.
 */
export const LOGIN_OTP_REUSE_WINDOW_MS = 30_000;
export const LOGIN_OTP_ISSUE_WINDOW_MS = 15 * 60_000;
export const LOGIN_OTP_MAX_UNUSED_PER_WINDOW = 5;

/** The columns of a `login_otps` row the decision needs. */
export interface RecentLoginOtp {
  created_at: string;
  expires_at: string;
  consumed_at: string | null;
  attempt_count: number;
}

export type LoginOtpDecision = 'reuse' | 'blocked' | 'issue';

export function decideLoginOtpIssue(recent: RecentLoginOtp[], maxAttempts: number, now: number = Date.now()): LoginOtpDecision {
  const unused = recent.filter((row) => !row.consumed_at);
  const newest = [...unused].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];

  // A code that is still good (not expired, not locked by wrong tries) and was only just issued already answers this request.
  if (
    newest &&
    now - Date.parse(newest.created_at) < LOGIN_OTP_REUSE_WINDOW_MS &&
    Date.parse(newest.expires_at) > now &&
    newest.attempt_count < maxAttempts
  ) {
    return 'reuse';
  }

  const unusedInWindow = unused.filter((row) => now - Date.parse(row.created_at) < LOGIN_OTP_ISSUE_WINDOW_MS);
  if (unusedInWindow.length >= LOGIN_OTP_MAX_UNUSED_PER_WINDOW) return 'blocked';

  return 'issue';
}
