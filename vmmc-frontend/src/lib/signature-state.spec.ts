import { describe, expect, it } from 'vitest'
import { canApprove, signatureNote, type SignatureState } from './signature-state'

const loading: SignatureState = { kind: 'loading' }
const ready: SignatureState = { kind: 'ready', id: 's1' }
const none: SignatureState = { kind: 'none' }
const failed: SignatureState = { kind: 'failed' }

describe('canApprove (the administrator\'s saved signature)', () => {
  it('is only true when the signature is known and saved', () => {
    expect(canApprove(ready)).toBe(true)
    expect(canApprove(loading)).toBe(false)
    expect(canApprove(none)).toBe(false)
    expect(canApprove(failed)).toBe(false)
  })
})

describe('signatureNote (what the review window says under the action)', () => {
  it('says nothing when there is a signature', () => {
    expect(signatureNote(ready)).toBeNull()
  })

  it('tells someone with no signature to set one up in Profile', () => {
    expect(signatureNote(none)).toBe('Set up your digital signature in Profile before approving.')
  })

  it('does not tell someone to set one up while it is still being checked', () => {
    expect(signatureNote(loading)).toBe('Checking your digital signature…')
    expect(signatureNote(loading)).not.toMatch(/set up/i)
  })

  it('does not say "set up" when the check itself failed: the person may already have one', () => {
    const note = signatureNote(failed)
    expect(note).toBe('Your digital signature could not be checked just now.')
    expect(note).not.toMatch(/set up/i)
  })
})
