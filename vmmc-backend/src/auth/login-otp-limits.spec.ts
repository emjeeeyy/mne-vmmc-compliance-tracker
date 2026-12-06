import {
  decideLoginOtpIssue,
  LOGIN_OTP_ISSUE_WINDOW_MS,
  LOGIN_OTP_MAX_UNUSED_PER_WINDOW,
  LOGIN_OTP_REUSE_WINDOW_MS,
  RecentLoginOtp,
} from './login-otp-limits';

const NOW = Date.parse('2026-12-04T08:00:00Z');
const MAX_ATTEMPTS = 5;
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** A code issued `ageMs` ago that is still within its 10 minutes, unused and untried, unless overridden. */
const code = (ageMs: number, over: Partial<RecentLoginOtp> = {}): RecentLoginOtp => ({
  created_at: new Date(NOW - ageMs).toISOString(),
  expires_at: new Date(NOW - ageMs + 10 * MINUTE).toISOString(),
  consumed_at: null,
  attempt_count: 0,
  ...over,
});

const decide = (recent: RecentLoginOtp[]) => decideLoginOtpIssue(recent, MAX_ATTEMPTS, NOW);

describe('decideLoginOtpIssue', () => {
  // Real bug (4 Dec 2026, slow connection): the browser repeated a slow login by itself and every copy created and emailed
  // its own code, so one click produced three emails and only the newest worked.
  it('issues a code when none was issued recently', () => {
    expect(decide([])).toBe('issue');
  });

  it('reuses a code issued seconds ago: a repeat of the same login must not create or email another', () => {
    expect(decide([code(5 * SECOND)])).toBe('reuse');
  });

  it('stops reusing a code once it is 30 seconds old', () => {
    expect(decide([code(LOGIN_OTP_REUSE_WINDOW_MS - 1)])).toBe('reuse');
    expect(decide([code(LOGIN_OTP_REUSE_WINDOW_MS + 1)])).toBe('issue');
  });

  it('does not reuse a code that has expired, is locked by wrong tries, or was already used', () => {
    expect(decide([code(20 * SECOND, { expires_at: new Date(NOW - SECOND).toISOString() })])).toBe('issue');
    expect(decide([code(5 * SECOND, { attempt_count: MAX_ATTEMPTS })])).toBe('issue');
    expect(decide([code(5 * SECOND, { consumed_at: new Date(NOW - 2 * SECOND).toISOString() })])).toBe('issue');
  });

  it('holds an account back after five unused codes in 15 minutes', () => {
    const unused = [40 * SECOND, 2 * MINUTE, 5 * MINUTE, 8 * MINUTE, 11 * MINUTE].map((age) => code(age));
    expect(unused).toHaveLength(LOGIN_OTP_MAX_UNUSED_PER_WINDOW);
    expect(decide(unused)).toBe('blocked');
  });

  it('still allows a fifth code when only four are unused', () => {
    expect(decide([40 * SECOND, 2 * MINUTE, 5 * MINUTE, 8 * MINUTE].map((age) => code(age)))).toBe('issue');
  });

  it('never counts codes that were used: signing in and out repeatedly is not penalised', () => {
    const used = Array.from({ length: 8 }, (_, i) => code((i + 1) * MINUTE, { consumed_at: new Date(NOW - (i + 1) * MINUTE + 5 * SECOND).toISOString() }));
    expect(decide(used)).toBe('issue');
  });

  it('lets old unused codes age out of the 15 minutes', () => {
    const old = Array.from({ length: 6 }, (_, i) => code(LOGIN_OTP_ISSUE_WINDOW_MS + (i + 1) * MINUTE));
    expect(decide(old)).toBe('issue');
  });

  it('treats a repeat of a login as a reuse even when the account is at the limit (it is not a new request)', () => {
    const atLimit = [5 * SECOND, 2 * MINUTE, 5 * MINUTE, 8 * MINUTE, 11 * MINUTE].map((age) => code(age));
    expect(decide(atLimit)).toBe('reuse');
  });
});
