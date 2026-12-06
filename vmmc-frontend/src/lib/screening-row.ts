/** How one row of "My Screening Progress" looks and what it says. The Hep B row can be approved (so it counts as done in the
 * progress ring) and still need a follow-up when the reviewer read the titer non-reactive; a plain green "Verified" there
 * would contradict the notice the person got, so the backend marks that row `followUp` and it is drawn as unfinished. */

/** What the row says if the backend marks a follow-up but sends no wording (the backend sends the same words). */
export const FOLLOW_UP_LABEL = 'Follow-up needed'

export interface ScreeningRowItem {
  status: 'VERIFIED' | 'DUE' | 'MISSING'
  detail: string | null
  /** Optional: an older backend does not send it, and then the row is drawn exactly as before. */
  followUp?: boolean
}

/** `done` picks the green look (a tick, plain colours); anything else is drawn amber. `label` is the words on the right. */
export function screeningRowLook(item: ScreeningRowItem): { done: boolean; label: string | null } {
  if (item.status !== 'VERIFIED') return { done: false, label: item.detail }
  if (item.followUp === true) return { done: false, label: item.detail?.trim() || FOLLOW_UP_LABEL }
  return { done: true, label: 'Verified' }
}
