import { buildEmailChangeCodeEmail, buildEmailChangedNoticeEmail } from './email-change.template';

const when = new Date('2026-12-09T03:00:00Z');

describe('buildEmailChangeCodeEmail', () => {
  const email = buildEmailChangeCodeEmail({ code: '482913', expiresMinutes: 10, requestedAt: when });

  it('carries the code in both the text and the page, and says how long it lasts', () => {
    expect(email.text).toContain('482913');
    expect(email.html).toContain('482 913');
    expect(email.text).toContain('10 minutes');
  });

  it('is about confirming a new address, not about signing in or resetting a password', () => {
    expect(email.subject).toMatch(/email/i);
    expect(email.subject).not.toMatch(/login|password/i);
    expect(email.text).not.toMatch(/reset your password|signing in/i);
  });

  it('tells someone who did not ask to ignore it', () => {
    expect(email.text).toMatch(/ignore this email/i);
  });

  // It goes to an address that is not proven yet. A mistyped one belongs to a stranger, who must not learn who uses the system.
  it('names nobody, because the address it goes to is not proven yet', () => {
    expect(email.text).toMatch(/^Hello,/);
    expect(email.html).toContain('Hello,');
    // Even a caller that passes a name (an old call site) cannot make it appear.
    const named = buildEmailChangeCodeEmail({ code: '111111', expiresMinutes: 10, requestedAt: when, name: 'Pio Ramirez' } as never);
    expect(named.html + named.text).not.toContain('Pio Ramirez');
  });
});

describe('buildEmailChangedNoticeEmail', () => {
  const email = buildEmailChangedNoticeEmail({ name: 'Pio Ramirez', newAddressMasked: 'p***@example.test', changedAt: when });

  it('names only the masked new address, never a full one', () => {
    expect(email.text).toContain('p***@example.test');
    expect(email.html).toContain('p***@example.test');
  });

  it('says what to do if it was not them', () => {
    expect(email.text).toMatch(/not you|did not do this|wasn't you/i);
    expect(email.text).toMatch(/administrator/i);
  });
});
