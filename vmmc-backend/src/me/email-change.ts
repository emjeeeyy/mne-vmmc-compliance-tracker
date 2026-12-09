import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { JwtService } from '@nestjs/jwt';

/**
 * Changing the sign-in email address, proved by a code sent to the NEW address.
 *
 * Why: the address is where every 2FA code goes. Saved without proof, one mistyped letter sent every code to an address
 * nobody owns and locked the person out (found 9 Dec 2026, staff-role review).
 *
 * How, with no table: the server emails a six-digit code to the new address and gives the browser a signed, short-lived
 * "pass" (the same kind of token the sign-up steps use, signed with RESET_TOKEN_SECRET). The pass names who asked, the
 * address they have now, the address they want, and a keyed fingerprint of the code. It never contains the code, and
 * the fingerprint cannot be guessed offline without the secret. Opening the pass AND typing the code that only the new
 * inbox received is the proof. Because the pass remembers the old address, it stops working the moment the change is done.
 *
 * What it is for: catching a typo. It does not stop someone who already holds the person's open session from using an
 * address of their own; the notice sent to the old address afterwards is the only warning that gives (see profile.service).
 */
export const EMAIL_CHANGE_TTL_MINUTES = 10;
const PURPOSE = 'email_change';

export interface EmailChangePass {
  employeeId: string;
  /** The address on the account when the code was sent. */
  from: string;
  /** The address the code was sent to, and the one the account will change to. */
  to: string;
  /** Keyed fingerprint of the code (never the code). */
  h: string;
}

const fingerprint = (secret: string, employeeId: string, to: string, code: string) =>
  createHmac('sha256', secret).update(`${employeeId}|${to}|${code}`).digest('hex');

/** A fresh code, and the pass that goes with it. The code is for the email; the pass is for the browser. */
export async function issueEmailChange(
  jwt: JwtService,
  secret: string,
  who: { employeeId: string; from: string; to: string },
): Promise<{ code: string; token: string }> {
  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  const token = await jwt.signAsync(
    { sub: who.employeeId, purpose: PURPOSE, from: who.from, email: who.to, h: fingerprint(secret, who.employeeId, who.to, code) },
    { secret, expiresIn: `${EMAIL_CHANGE_TTL_MINUTES}m` },
  );
  return { code, token };
}

/** What a pass says, or null when it is expired, altered, signed with another secret, or made for something else. */
export async function openEmailChange(jwt: JwtService, secret: string, token: string): Promise<EmailChangePass | null> {
  try {
    const payload = await jwt.verifyAsync<{ sub?: unknown; purpose?: unknown; from?: unknown; email?: unknown; h?: unknown }>(token, { secret });
    if (payload.purpose !== PURPOSE) return null;
    if (typeof payload.sub !== 'string' || typeof payload.from !== 'string' || typeof payload.email !== 'string' || typeof payload.h !== 'string') return null;
    return { employeeId: payload.sub, from: payload.from, to: payload.email, h: payload.h };
  } catch {
    return null;
  }
}

/** True only for exactly six digits that are the code this pass was made for. Compared in constant time. */
export function codeMatches(secret: string, pass: Pick<EmailChangePass, 'employeeId' | 'to' | 'h'>, code: string): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const expected = Buffer.from(fingerprint(secret, pass.employeeId, pass.to, code), 'hex');
  const given = Buffer.from(pass.h, 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** "j***@gmail.com": enough for the person to recognise it, not enough to learn the address from an email. */
export function maskEmail(raw: string): string {
  const address = raw.trim().toLowerCase();
  const at = address.lastIndexOf('@');
  if (at < 1 || at === address.length - 1) return '***';
  return `${address[0]}***${address.slice(at)}`;
}
