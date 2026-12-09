import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

/**
 * Seals the sign-in session that waits in `login_otps` while the emailed code is typed (HANDOFF row 32).
 *
 * The password step has already made a real session, and the code step has only the employee ID, the portal and the code to go
 * on, so the session has to wait somewhere. It used to wait as the plain access token: anyone who could read that table (a
 * database backup, a leaked read-only key, an over-broad SQL grant) held a working session for every person mid sign-in,
 * second factor skipped. Sealed, a copy of the table is useless without the server's secret.
 *
 * AES-256-GCM, so a changed value is refused, not read as nonsense. The key is derived from the secret the server already has
 * (RESET_TOKEN_SECRET) with a label of its own, so nothing new has to be set on the server and this key opens nothing else.
 * Each seal is bound to the person it is for, so a sealed value copied onto someone else's row opens for nobody.
 *
 * Form: `v1:` + iv . tag . body, each base64url. Anything not in that form (a plain token left from before, a cut value, an
 * empty string) opens as null, and the caller asks the person to sign in again.
 */
const VERSION = 'v1:';
const KEY_LABEL = 'vmmc login-code pending session';

function keyFrom(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, '', KEY_LABEL, 32));
}

export function sealPendingToken(token: string, secret: string, personId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(secret), iv);
  cipher.setAAD(Buffer.from(personId, 'utf8'));
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return VERSION + [iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url')).join('.');
}

/** The token that was sealed, or null when this is not a value sealed with this secret for this person. */
export function openPendingToken(sealed: string, secret: string, personId: string): string | null {
  if (!sealed.startsWith(VERSION)) return null;
  const parts = sealed.slice(VERSION.length).split('.');
  if (parts.length !== 3) return null;
  try {
    const [iv, tag, body] = parts.map((part) => Buffer.from(part, 'base64url'));
    if (iv.length !== 12 || tag.length !== 16 || body.length === 0) return null;
    const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret), iv);
    decipher.setAAD(Buffer.from(personId, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
