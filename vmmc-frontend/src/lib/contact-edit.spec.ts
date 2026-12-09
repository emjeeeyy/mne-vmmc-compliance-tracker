import { describe, expect, it } from 'vitest'
import { emailChanged, isPlausibleEmail, otherChanges } from './contact-edit'

describe('emailChanged', () => {
  it('is false for the same address, however it was typed (case and stray spaces do not count)', () => {
    expect(emailChanged('pio@example.test', 'pio@example.test')).toBe(false)
    expect(emailChanged('  PIO@Example.Test ', 'pio@example.test')).toBe(false)
  })

  it('is true for a different address, even by one letter', () => {
    expect(emailChanged('pio@example.test', 'pi0@example.test')).toBe(true)
    expect(emailChanged('', 'pio@example.test')).toBe(true)
  })
})

describe('isPlausibleEmail', () => {
  it.each(['pio@example.test', 'first.last+tag@mail.example.ph', 'a@b.co'])('accepts %j', raw => expect(isPlausibleEmail(raw)).toBe(true))

  it.each(['', 'pio', 'pio@', '@example.test', 'pio@example', 'pio @example.test', 'pio@@example.test', 'a b@c.de'])('rejects %j', raw => expect(isPlausibleEmail(raw)).toBe(false))

  it('ignores spaces around the address, as the server does', () => {
    expect(isPlausibleEmail('  pio@example.test  ')).toBe(true)
  })
})

describe('otherChanges: what still has to be saved after the new email address is confirmed', () => {
  const saved = { name: 'Pio Ramirez', phone: '+639171234567' }

  it('is empty when neither the name nor the number was touched', () => {
    expect(otherChanges({ name: 'Pio Ramirez', phone: '+639171234567' }, saved)).toEqual({})
    expect(otherChanges({ name: '  Pio Ramirez ', phone: '0917 123 4567' }, saved)).toEqual({}) // same, written another way
  })

  it('carries a changed name, trimmed', () => {
    expect(otherChanges({ name: '  Pio R. Ramirez ', phone: saved.phone }, saved)).toEqual({ fullName: 'Pio R. Ramirez' })
  })

  it('carries a changed number, and null when it was emptied', () => {
    expect(otherChanges({ name: saved.name, phone: '+639181234567' }, saved)).toEqual({ phone: '+639181234567' })
    expect(otherChanges({ name: saved.name, phone: '' }, saved)).toEqual({ phone: null })
  })

  it('carries both when both changed', () => {
    expect(otherChanges({ name: 'New Name', phone: '' }, saved)).toEqual({ fullName: 'New Name', phone: null })
  })
})
