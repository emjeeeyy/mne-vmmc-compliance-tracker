import { describe, expect, it } from 'vitest'
import { NO_NUMBER_PROMPT, isValidPhMobile, needsMobilePrompt, phoneChange, toE164, toNationalDigits } from './phone'

describe('needsMobilePrompt', () => {
  it('asks a staff member with no saved number', () => {
    expect(needsMobilePrompt('staff', '', true)).toBe(true)
  })

  it('asks when the saved value is only spaces or a bare country code (no usable number)', () => {
    expect(needsMobilePrompt('staff', '   ', true)).toBe(true)
    expect(needsMobilePrompt('staff', '+63', true)).toBe(true)
  })

  it('does not ask someone who has a number saved', () => {
    expect(needsMobilePrompt('staff', '+639171234567', true)).toBe(false)
  })

  it('waits for the saved profile to load, so it does not flash for people who do have a number', () => {
    expect(needsMobilePrompt('staff', '', false)).toBe(false)
  })

  it('does not ask an administrator, who has no screening reminders to text', () => {
    expect(needsMobilePrompt('admin', '', true)).toBe(false)
  })

  it('says it plainly: no number saved, and what that means', () => {
    expect(NO_NUMBER_PROMPT).toMatch(/no mobile number/i)
    expect(NO_NUMBER_PROMPT).toMatch(/text reminders/i)
  })
})

describe('toNationalDigits', () => {
  it.each([
    ['9171234567', '9171234567'],
    ['09171234567', '9171234567'], // the leading 0 is dropped
    ['0917 123 4567', '9171234567'],
    ['+639171234567', '9171234567'],
    ['+63 917 123 4567', '9171234567'],
    ['639171234567', '9171234567'],
    ['0', ''], // a lone leading 0 vanishes as it is typed
    ['', ''],
    ['abc', ''],
  ])('cleans %j', (raw, expected) => expect(toNationalDigits(raw)).toBe(expected))

  it('never returns more than 10 digits', () => expect(toNationalDigits('917123456789')).toBe('9171234567'))

  it('does not eat a "63" that is just the start of a short number being typed', () => {
    expect(toNationalDigits('63')).toBe('63')
    expect(toNationalDigits('6391')).toBe('6391')
  })

  it('is stable: cleaning an already-clean value changes nothing', () => {
    const once = toNationalDigits('+63 917 123 4567')
    expect(toNationalDigits(once)).toBe(once)
  })
})

describe('toE164', () => {
  it.each([
    ['09171234567', '+639171234567'],
    ['9171234567', '+639171234567'],
    ['+63 917 123 4567', '+639171234567'],
    ['917', '+63917'], // partial while typing
  ])('%j becomes %j', (raw, expected) => expect(toE164(raw)).toBe(expected))

  it('stays empty when nothing is typed, so no bare "+63" is ever saved', () => {
    expect(toE164('')).toBe('')
    expect(toE164('0')).toBe('')
  })

  it('round-trips: a stored +63 value reloads into the same number', () => {
    expect(toE164(toE164('09171234567'))).toBe('+639171234567')
  })
})

// Real bug (found 9 Dec 2026): a blank number was never sent, so a saved number could not be removed. And the server never
// returned the saved number, so the box was always blank: a "send blank = remove" rule alone would have wiped every saved
// number on every save. So the number is sent only when the person actually changed it.
describe('phoneChange', () => {
  it('sends nothing when the number was not touched', () => {
    expect(phoneChange('+639171234567', '+639171234567')).toEqual({})
    expect(phoneChange('', '')).toEqual({})
  })

  it('sends null when the person emptied the box, which removes the saved number', () => {
    expect(phoneChange('', '+639171234567')).toEqual({ phone: null })
  })

  it('sends the new number in +63 form when it was changed or added', () => {
    expect(phoneChange('+639181234567', '+639171234567')).toEqual({ phone: '+639181234567' })
    expect(phoneChange('+639171234567', '')).toEqual({ phone: '+639171234567' })
    expect(phoneChange('09171234567', '')).toEqual({ phone: '+639171234567' })
  })

  it('treats the same number written another way as unchanged', () => {
    expect(phoneChange('0917 123 4567', '+639171234567')).toEqual({})
  })

  it('reads a lone 0 as nothing typed, so it removes the number like an empty box (a bare +63 is never sent)', () => {
    expect(phoneChange('0', '+639171234567')).toEqual({ phone: null })
  })
})

describe('isValidPhMobile', () => {
  it.each(['9171234567', '09171234567', '+639171234567', '+63 917 123 4567'])('accepts %j', raw => expect(isValidPhMobile(raw)).toBe(true))
  it.each(['', '917123456', '8171234567', '0', '+63'])('rejects %j', raw => expect(isValidPhMobile(raw)).toBe(false))
})
