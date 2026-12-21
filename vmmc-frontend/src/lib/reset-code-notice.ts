/** The words on Forgot Password after the first step, and the two helpers they need.
 *
 * The page lets a person identify themselves by email address or by phone number, but the code only ever goes by email (the
 * server looks the account up by either, then emails the address on file, and answers the same whether or not an account was
 * found). So the page must never say a text message or a link was sent, and never repeat a phone number back as if the code
 * went there (HANDOFF row 54). */

/** Anything that starts with a digit is a phone number being typed; the field then takes digits only. */
export function isPhoneAttempt(value: string): boolean {
  return /^\d/.test(value.trim())
}

/** `juan@example.com` -> `ju••@example.com`: the first two letters stay, and at least three characters are hidden. */
export function maskEmail(value: string): string {
  const [user, domain = ''] = value.trim().split('@')
  const visible = user.slice(0, 2)
  return `${visible}${'•'.repeat(Math.max(user.length - 2, 3))}@${domain}`
}

/** The code is good for this long (OTP_TTL_MINUTES in the backend's auth.service.ts). */
const CODE_MINUTES = 10

export interface ResetCodeNotice {
  title: string
  body: string
}

/** What to tell the person once the request went out. "If an account matches" because the answer is the same either way. */
export function resetCodeNotice(contact: string): ResetCodeNotice {
  const where = isPhoneAttempt(contact)
    ? 'that phone number, we sent a 6-digit code to the email address on file for it'
    : `${maskEmail(contact)}, we sent a 6-digit code to that email address`
  return {
    title: 'Check your email',
    body: `If an account matches ${where}. Enter it below. It can take a minute to arrive, so check your spam folder too. The code works for ${CODE_MINUTES} minutes.`,
  }
}
