import { JwtService } from '@nestjs/jwt';
import { codeMatches, issueEmailChange, maskEmail, openEmailChange } from './email-change';

const SECRET = 'test-secret-for-email-change';
const jwt = new JwtService();
const WHO = { employeeId: 'employee-1', from: 'old@vmmc.gov.ph', to: 'new@vmmc.gov.ph' };

describe('issueEmailChange / openEmailChange', () => {
  it('gives a 6-digit code and a signed pass that opens to who asked, from which address and to which', async () => {
    const { code, token } = await issueEmailChange(jwt, SECRET, WHO);

    expect(code).toMatch(/^\d{6}$/);
    const opened = await openEmailChange(jwt, SECRET, token);
    expect(opened).toMatchObject(WHO);
  });

  it('never carries the code itself in the pass (only a keyed fingerprint of it), so reading the pass reveals nothing', async () => {
    const { code, token } = await issueEmailChange(jwt, SECRET, WHO);

    const payload = Buffer.from(token.split('.')[1], 'base64url').toString('utf8');
    expect(payload).not.toContain(code);
  });

  it('accepts the right code and refuses a wrong one', async () => {
    const { code, token } = await issueEmailChange(jwt, SECRET, WHO);
    const opened = (await openEmailChange(jwt, SECRET, token))!;

    expect(codeMatches(SECRET, opened, code)).toBe(true);
    expect(codeMatches(SECRET, opened, code === '000000' ? '000001' : '000000')).toBe(false);
  });

  it('ties the code to who asked and to which address: the right digits no longer match if either is swapped', async () => {
    const { code, token } = await issueEmailChange(jwt, SECRET, WHO);
    const opened = (await openEmailChange(jwt, SECRET, token))!;

    expect(codeMatches(SECRET, opened, code)).toBe(true);
    expect(codeMatches(SECRET, { ...opened, to: 'someone.else@vmmc.gov.ph' }, code)).toBe(false);
    expect(codeMatches(SECRET, { ...opened, employeeId: 'employee-2' }, code)).toBe(false);
  });

  it.each(['', '12345', '1234567', 'abcdef', ' 123456'])('refuses a code that is not six digits: %j', async (bad) => {
    const { token } = await issueEmailChange(jwt, SECRET, WHO);
    const opened = (await openEmailChange(jwt, SECRET, token))!;
    expect(codeMatches(SECRET, opened, bad)).toBe(false);
  });

  it('does not open a pass signed with another secret, or one that was altered', async () => {
    const { token } = await issueEmailChange(jwt, SECRET, WHO);

    expect(await openEmailChange(jwt, 'another-secret', token)).toBeNull();
    const [head, body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), email: 'attacker@evil.test' })).toString('base64url');
    expect(await openEmailChange(jwt, SECRET, `${head}.${forged}.${sig}`)).toBeNull();
    expect(await openEmailChange(jwt, SECRET, 'not-a-token')).toBeNull();
  });

  it('does not open a pass that has expired', async () => {
    const expired = await jwt.signAsync({ sub: 'employee-1', purpose: 'email_change', from: WHO.from, email: WHO.to, h: 'x' }, { secret: SECRET, expiresIn: -30 });
    expect(await openEmailChange(jwt, SECRET, expired)).toBeNull();
  });

  it('does not open a pass made for something else (a sign-up or password-reset pass uses the same secret)', async () => {
    const other = await jwt.signAsync({ sub: 'employee-1', purpose: 'password_reset', from: WHO.from, email: WHO.to, h: 'x' }, { secret: SECRET, expiresIn: '5m' });
    expect(await openEmailChange(jwt, SECRET, other)).toBeNull();
  });
});

describe('maskEmail', () => {
  it.each([
    ['juan.delacruz@gmail.com', 'j***@gmail.com'],
    ['a@vmmc.gov.ph', 'a***@vmmc.gov.ph'],
    ['  Pio@Example.Test ', 'p***@example.test'],
  ])('shows only the first letter and the domain: %j', (raw, masked) => expect(maskEmail(raw)).toBe(masked));

  it('never fails on something that is not an address', () => {
    expect(maskEmail('')).toBe('***');
    expect(maskEmail('nonsense')).toBe('***');
  });
});
