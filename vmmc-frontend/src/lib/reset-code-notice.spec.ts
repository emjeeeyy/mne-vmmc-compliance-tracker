import { describe, expect, it } from 'vitest'
import { isPhoneAttempt, maskEmail, resetCodeNotice } from './reset-code-notice'

// Row 54: Forgot Password accepts an email address or a phone number to find the account, but the code only ever goes by email.
// The page used to say "Check your SMS" and "we sent a reset link to <the number>" for a phone number, and "reset link" and
// "the code mentioned in the text" for an email address too. Neither a link nor a text message is ever sent.

describe('isPhoneAttempt', () => {
  it('treats anything that starts with a digit as a phone number', () => {
    expect(isPhoneAttempt('09171234567')).toBe(true)
    expect(isPhoneAttempt('  0917')).toBe(true)
  })
  it('treats everything else as an email address', () => {
    expect(isPhoneAttempt('juan@example.com')).toBe(false)
    expect(isPhoneAttempt('')).toBe(false)
  })
})

describe('maskEmail', () => {
  it('keeps the first two letters and the domain', () => {
    expect(maskEmail('juan@example.com')).toBe('ju•••@example.com')
  })
  it('always hides at least three characters, even for a short name', () => {
    expect(maskEmail('ab@x.com')).toBe('ab•••@x.com')
  })
  it('ignores spaces around what was typed', () => {
    expect(maskEmail('  juan@example.com ')).toBe('ju•••@example.com')
  })
})

describe('resetCodeNotice', () => {
  const FALSE_CLAIMS = /sms|text message|the text|reset link|a link|\blink\b/i

  it('asks the person to check their email, whichever way they identified themselves', () => {
    expect(resetCodeNotice('juan@example.com').title).toBe('Check your email')
    expect(resetCodeNotice('09171234567').title).toBe('Check your email')
  })

  it('for an email address, names the masked address and the real facts about the code', () => {
    const { body } = resetCodeNotice('juan@example.com')
    expect(body).toContain('ju•••@example.com')
    expect(body).toContain('6-digit code')
    expect(body).toContain('10 minutes')
    expect(body).toMatch(/spam/i)
  })

  it('for a phone number, says the code goes to the email on file and does not repeat the number', () => {
    const { body } = resetCodeNotice('09171234567')
    expect(body).toMatch(/email address (we have )?on file/i)
    expect(body).not.toMatch(/\d{3}/)
    expect(body).not.toContain('•')
    expect(body).toContain('6-digit code')
  })

  it('does not say whether an account was found: the server gives the same answer either way', () => {
    for (const contact of ['juan@example.com', '09171234567']) {
      expect(resetCodeNotice(contact).body).toMatch(/^If an account /)
    }
  })

  it('never claims a text message or a link was sent', () => {
    for (const contact of ['juan@example.com', '09171234567']) {
      const { title, body } = resetCodeNotice(contact)
      expect(title).not.toMatch(FALSE_CLAIMS)
      expect(body).not.toMatch(FALSE_CLAIMS)
    }
  })
})
