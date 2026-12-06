import { describe, expect, it } from 'vitest'
import { LOGIN_CODE_MINUTES, TWO_FACTOR_STATUS, twoFactorExplanation } from './two-factor'

describe('two-factor wording', () => {
  it('says the status is Required, not a switch position', () => {
    expect(TWO_FACTOR_STATUS).toBe('Required')
  })
  it('the code lifetime matches the backend (10 minutes)', () => {
    expect(LOGIN_CODE_MINUTES).toBe(10)
  })
  it('names the address the code goes to, and says it cannot be turned off', () => {
    const text = twoFactorExplanation('ana@example.ph')
    expect(text).toContain('emailed to ana@example.ph.')
    expect(text).toContain('6-digit code')
    expect(text).toContain('expires after 10 minutes')
    expect(text).toContain('cannot be turned off')
  })
  it('trims the address, and falls back to a true phrase while it is empty or blank', () => {
    expect(twoFactorExplanation('  ana@example.ph  ')).toContain('emailed to ana@example.ph.')
    expect(twoFactorExplanation('')).toContain('emailed to your account email.')
    expect(twoFactorExplanation('   ')).toContain('emailed to your account email.')
  })
})
