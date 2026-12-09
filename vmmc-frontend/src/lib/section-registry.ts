import { longDate } from './registry'

/**
 * The unit head's section registry (the cards on My Clearance & Logs): what each card says about a person, and how the list is
 * searched, filtered and ordered. Kept out of the screen so the words and the rules are tested, not trusted by eye.
 *
 * The paper's unit head screen (Table 3.6.1.3) puts a status tag on every personnel card ("CLEARED, OVERDUE, NON-COMPLIANT") and
 * a live search by name, ID or compliance state. The cards used to tag only the bad cases, and the search box promised "compliance
 * state" while matching only name and ID. The three words are the administrator registry's own (Up to Date / Due Soon / Overdue),
 * worked out on the server by one rule (`common/clearance-bucket.ts`), so the two screens cannot disagree.
 */

export type SectionBucket = 'UP_TO_DATE' | 'DUE_SOON' | 'OVERDUE'
export type SectionFilter = 'ALL' | SectionBucket

/** The fields of a GET /compliance/tracker row that these helpers read. */
export interface SectionEntry {
  employeeId: string
  fullName: string
  status: 'COMPLIANT' | 'PENDING' | 'NON_COMPLIANT' | 'OVERDUE'
  clinicalStatus: 'COMPLIANT' | 'CRITICAL' | 'PENDING'
  dueDate: string
  examDate: string | null
  /** Optional on purpose: a new frontend can meet an old backend for a while after a deploy, which does not send it. */
  bucket?: SectionBucket
}

/** Where the person stands. The server's word when it sent one; otherwise worked out from the status, which is the same rule
 * without the one check that needs today's date (a deadline that passed while the stored status had not yet caught up). */
export function bucketOf(entry: SectionEntry): SectionBucket {
  if (entry.bucket) return entry.bucket
  if (entry.clinicalStatus === 'CRITICAL' || entry.status === 'OVERDUE') return 'OVERDUE'
  return entry.status === 'COMPLIANT' ? 'UP_TO_DATE' : 'DUE_SOON'
}

export type TagTone = 'green' | 'amber' | 'red'

/** The tag every card carries. A Critical case is named Critical, even when the paperwork came in on time. */
export function cardTag(entry: SectionEntry): { label: string; tone: TagTone } {
  if (entry.clinicalStatus === 'CRITICAL') return { label: 'Critical', tone: 'red' }
  const bucket = bucketOf(entry)
  if (bucket === 'UP_TO_DATE') return { label: 'Cleared', tone: 'green' }
  if (bucket === 'DUE_SOON') return { label: 'Due Soon', tone: 'amber' }
  return { label: 'Overdue', tone: 'red' }
}

/** The card's edge colour. It used to be red only for a clinical alert, so an Overdue person could sit under a green edge. */
export function stripColor(entry: SectionEntry): string {
  const { tone } = cardTag(entry)
  return tone === 'red' ? '#e53e3e' : tone === 'amber' ? '#dd8b3a' : '#38a169'
}

/** The deadline, for the people it matters for. Nothing for a cleared person or a Critical case: their tag already says it. */
export function dueLine(entry: SectionEntry): string | null {
  if (entry.clinicalStatus === 'CRITICAL') return null
  const bucket = bucketOf(entry)
  if (bucket === 'UP_TO_DATE') return null
  return bucket === 'DUE_SOON' ? `Due ${longDate(entry.dueDate)}` : `Was due ${longDate(entry.dueDate)}`
}

/** The paper's own label where there is an exam to look at; a plain one for a person with no exam on file, who still gets a button. */
export function viewButtonLabel(entry: SectionEntry): string {
  return entry.examDate ? 'View Official X-Ray PDF' : 'View Record'
}

export function sectionCounts(entries: SectionEntry[]): Record<SectionFilter, number> {
  const counts: Record<SectionFilter, number> = { ALL: entries.length, UP_TO_DATE: 0, DUE_SOON: 0, OVERDUE: 0 }
  for (const entry of entries) counts[bucketOf(entry)] += 1
  return counts
}

/** Critical first, then Overdue, Due Soon and Cleared: the reason a unit head opens this page is the people who need action. */
function rank(entry: SectionEntry): number {
  if (entry.clinicalStatus === 'CRITICAL') return 0
  return { OVERDUE: 1, DUE_SOON: 2, UP_TO_DATE: 3 }[bucketOf(entry)]
}

/** Name or Employee ID, the two things the search box promises, case and surrounding spaces ignored. */
function matches(entry: SectionEntry, search: string): boolean {
  const q = search.trim().toLowerCase()
  return !q || entry.fullName.toLowerCase().includes(q) || entry.employeeId.toLowerCase().includes(q)
}

/** The list as the screen shows it. Returns a new list; the one it was given is left alone. */
export function filterSection<T extends SectionEntry>(entries: T[], search: string, filter: SectionFilter): T[] {
  return entries
    .filter((entry) => (filter === 'ALL' || bucketOf(entry) === filter) && matches(entry, search))
    .sort((a, b) => rank(a) - rank(b) || a.fullName.localeCompare(b.fullName))
}

/** The address of the registry, already filtered: the dashboard's tiles and its "see all" link open it this way. */
export function registryPath(filter: SectionFilter): string {
  return filter === 'ALL' ? '/compliance' : `/compliance?status=${filter}`
}

/** The filter named in the address (`?status=OVERDUE`). Anything it does not know is All, so a mistyped address still shows the whole section. */
export function parseSectionFilter(value: string | null | undefined): SectionFilter {
  const word = (value ?? '').toUpperCase()
  return SECTION_FILTERS.find((f) => f.value === word)?.value ?? 'ALL'
}

/**
 * My Clearance & Logs has two views for a unit head. The paper gives a unit head everything staff have, so besides the registry of
 * their section they get their own submission history (the staff page); the nav has no room for a fifth link, so the page carries a
 * switch. The registry is first and the one the page opens on: it is the unit head's main job, and the dashboard's links
 * (`?status=OVERDUE`) land on it.
 */
export type ClearanceView = 'registry' | 'mine'

export const CLEARANCE_VIEWS: { value: ClearanceView; label: string }[] = [
  { value: 'registry', label: 'Staff Registry' },
  { value: 'mine', label: 'My Clearance' },
]

export const DEFAULT_CLEARANCE_VIEW: ClearanceView = 'registry'

export const SECTION_SEARCH_PLACEHOLDER = 'Search by name or Employee ID'

export const SECTION_FILTERS: { value: SectionFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'UP_TO_DATE', label: 'Cleared' },
  { value: 'DUE_SOON', label: 'Due Soon' },
  { value: 'OVERDUE', label: 'Overdue' },
]
