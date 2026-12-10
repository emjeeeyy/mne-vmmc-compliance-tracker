/**
 * The administrator's saved signature, as the review window needs it. A failed read used to look like "no signature" (the window
 * said "Set up your digital signature in Profile" to someone who has one) and, while it was loading, said the same. Four states,
 * four sentences.
 */
export type SignatureState = { kind: 'loading' } | { kind: 'ready'; id: string } | { kind: 'none' } | { kind: 'failed' }

export function canApprove(state: SignatureState): boolean {
  return state.kind === 'ready'
}

export function signatureNote(state: SignatureState): string | null {
  switch (state.kind) {
    case 'ready':
      return null
    case 'none':
      return 'Set up your digital signature in Profile before approving.'
    case 'loading':
      return 'Checking your digital signature…'
    case 'failed':
      return 'Your digital signature could not be checked just now.'
  }
}
