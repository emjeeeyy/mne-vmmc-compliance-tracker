import { UPLOAD_CATEGORIES, uploadPath, type UploadCategory } from './dashboard-extras'

/** The part of one of a person's uploads that decides what the history shows for a rejection. */
export interface HistoryDoc {
  id: string
  docType: string
  reviewStatus: 'PENDING' | 'APPROVED' | 'REJECTED'
  /** True on the one rejection per category that is still owed. Optional: an older backend does not send it. */
  sendAgain?: boolean
}

/** A rejection the person still has to redo. An older rejection, or one already answered by a newer upload, is history.
 * No flag at all means an older backend: show the rejection as owed, the way it was before the flag existed. */
export function isOpenRejection(doc: Pick<HistoryDoc, 'reviewStatus' | 'sendAgain'>): boolean {
  return doc.reviewStatus === 'REJECTED' && doc.sendAgain !== false
}

/** The day an upload was sent, as "Dec 3, 2026", the way every other date in the app reads (the history used to show "2026-12-03").
 * The day is the hospital's (Manila), so a late-evening upload never shows as the day before or after. */
export function submittedOn(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' })
}

/** Who looked at an upload. Nobody has yet while it is pending, and the old column said "TB DOTS Reviewer" there, as if a
 * named person already had it. */
export const NOT_YET_REVIEWED = 'Not yet reviewed'

export function reviewedByLabel(doc: { reviewStatus: HistoryDoc['reviewStatus']; reviewedBy?: string | null }): string {
  if (doc.reviewStatus === 'PENDING') return NOT_YET_REVIEWED
  return doc.reviewedBy || 'TB DOTS Reviewer'
}

/** The upload category a document type names, or null for a type the Submit form does not know. */
export function categoryOf(docType: string): UploadCategory | null {
  return UPLOAD_CATEGORIES.find((category: UploadCategory) => category === docType) ?? null
}

/** The Submit page with this category already chosen (the plain page for a category this screen does not know). */
export function resendPathFor(docType: string): string {
  const known = categoryOf(docType)
  return known ? uploadPath(known) : '/upload'
}

/** The history after a new upload went through: it comes first, and an open rejection in its category is closed
 * (it was just sent again), the same rule the server applies when the list is loaded next. */
export function afterNewSubmission<T extends HistoryDoc>(previous: T[], created: T): T[] {
  return [
    { ...created, sendAgain: false },
    ...previous.map((doc) => (doc.docType === created.docType ? { ...doc, sendAgain: false } : doc)),
  ]
}
