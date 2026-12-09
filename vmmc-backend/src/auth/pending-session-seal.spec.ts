import { openPendingToken, sealPendingToken } from './pending-session-seal';

/**
 * The sign-in session that waits in `login_otps` while the emailed code is typed (HANDOFF row 32). It was stored as the plain
 * access token, so anyone who could read the table could use every pending session without the code. It is now stored sealed.
 */
const SECRET = 'a-long-secret-for-the-tests';
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhdXRoLTEifQ.c2lnbmF0dXJl';
const PERSON = 'emp-1';

describe('pending sign-in session seal', () => {
  it('opens what it sealed', () => {
    expect(openPendingToken(sealPendingToken(TOKEN, SECRET, PERSON), SECRET, PERSON)).toBe(TOKEN);
  });

  it('does not store the token, or any readable piece of it', () => {
    const sealed = sealPendingToken(TOKEN, SECRET, PERSON);

    expect(sealed.startsWith('v1:')).toBe(true);
    expect(sealed).not.toContain(TOKEN);
    expect(sealed).not.toContain('eyJhbGci');
    expect(Buffer.from(sealed.slice(3).replace(/[.]/g, ''), 'base64url').toString('utf8')).not.toContain('eyJ');
  });

  it('seals the same token differently each time, so two rows never show that they hold the same session', () => {
    expect(sealPendingToken(TOKEN, SECRET, PERSON)).not.toBe(sealPendingToken(TOKEN, SECRET, PERSON));
  });

  it('refuses a different secret, another person, a changed byte, a cut-short value and a plain token', () => {
    const sealed = sealPendingToken(TOKEN, SECRET, PERSON);
    const [iv, tag, body] = sealed.slice(3).split('.');
    const changed = Buffer.from(body, 'base64url');
    changed[0] ^= 1;
    const flipped = `v1:${iv}.${tag}.${changed.toString('base64url')}`;

    expect(openPendingToken(sealed, 'another-secret-entirely', PERSON)).toBeNull();
    expect(openPendingToken(sealed, SECRET, 'emp-2')).toBeNull();
    expect(openPendingToken(flipped, SECRET, PERSON)).toBeNull();
    expect(openPendingToken(sealed.slice(0, sealed.length - 6), SECRET, PERSON)).toBeNull();
    expect(openPendingToken(`v1:${iv}.${tag}`, SECRET, PERSON)).toBeNull();
    expect(openPendingToken(TOKEN, SECRET, PERSON)).toBeNull();
    expect(openPendingToken('', SECRET, PERSON)).toBeNull();
  });
});
