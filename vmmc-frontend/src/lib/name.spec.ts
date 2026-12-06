import { describe, expect, it } from 'vitest'
import { displayNameError, MAX_NAME_LENGTH } from './name'

describe('displayNameError', () => {
  it.each(['Ana Reyes', "Maria O'Brien-Santos", 'Dela Cruz, Juan Jr.', 'Muñoz Núñez', '李小龍', 'A'])('accepts a real name: %s', (name) => {
    expect(displayNameError(name)).toBeNull()
  })

  it('allows exactly the maximum length and refuses one more', () => {
    expect(displayNameError('a'.repeat(MAX_NAME_LENGTH))).toBeNull()
    expect(displayNameError('a'.repeat(MAX_NAME_LENGTH + 1))).toBe('Your name can be at most 100 characters.')
  })

  it('counts the length after trimming, so stray spaces never cause a refusal', () => {
    expect(displayNameError(`  ${'a'.repeat(MAX_NAME_LENGTH)}  `)).toBeNull()
  })

  it('refuses a blank name and one that is only spaces', () => {
    expect(displayNameError('')).toBe('Enter your name.')
    expect(displayNameError('     ')).toBe('Enter your name.')
  })

  it.each([
    ['a tag', '<b>Ana</b>'],
    ['a link', '<a href="https://evil.test">Sign in</a>'],
    ['a lone <', 'Ana < Reyes'],
    ['a lone >', 'Ana > Reyes'],
    ['a line break', 'Ana\nReyes'],
    ['a carriage return', 'Ana\rReyes'],
    ['a tab inside', 'Ana\tReyes'],
    ['a NUL', 'Ana\u0000Reyes'],
    ['DEL', 'Ana\u007fReyes'],
    ['a C1 control', 'Ana\u0085Reyes'],
  ])('refuses %s', (_label, name) => {
    expect(displayNameError(name)).toBe('Your name cannot contain < or > or line breaks.')
  })

  it('does not mistake accented or non-Latin letters for control characters', () => {
    expect(displayNameError('Ñandú Ωmega ß ñ é 本')).toBeNull()
  })
})
