import { longDate } from './registry'
import { registryPath, type SectionFilter, type TagTone } from './section-registry'

/**
 * The unit head's section on the dashboard: three counts, the overdue people, and the way on to the registry. Kept out of the
 * screen so the words and the numbers are tested, not trusted by eye.
 *
 * The paper's own test for this screen is "the unit head finds all Overdue employees on the dashboard". The three words are the
 * registry's (`section-registry.ts`) and the numbers come from the same rows on the server (`dashboard/section-overview.ts`), so
 * a count here is the count on the registry's chip.
 */

/** One overdue person, as GET /dashboard/overview sends them to a unit head: only what the list shows. */
export interface SectionPerson {
  employeeId: string
  fullName: string
  jobTitle: string | null
  status: 'CRITICAL' | 'OVERDUE'
  dueDate: string
}

export interface SectionOverview {
  total: number
  counts: { upToDate: number; dueSoon: number; overdue: number }
  /** Critical first, then the longest overdue; the server cuts it at ten, `counts.overdue` is the true number. */
  needsAction: SectionPerson[]
}

export interface SectionTile {
  filter: SectionFilter
  label: string
  count: number
  href: string
  tone: TagTone
}

/** Cleared, Due Soon and Overdue, each a way into the registry with that word already chosen. */
export function sectionTiles(section: SectionOverview): SectionTile[] {
  return [
    { filter: 'UP_TO_DATE', label: 'Cleared', count: section.counts.upToDate, href: registryPath('UP_TO_DATE'), tone: 'green' },
    { filter: 'DUE_SOON', label: 'Due Soon', count: section.counts.dueSoon, href: registryPath('DUE_SOON'), tone: 'amber' },
    { filter: 'OVERDUE', label: 'Overdue', count: section.counts.overdue, href: registryPath('OVERDUE'), tone: 'red' },
  ]
}

/** One plain sentence about the whole section. */
export function clearedLine(section: SectionOverview): string {
  if (section.total === 0) return 'No staff are on file for your section yet.'
  return `${section.counts.upToDate} of ${section.total} staff cleared (${Math.round((section.counts.upToDate / section.total) * 100)}%)`
}

/** A Critical case is named Critical, even when the paperwork came in on time; everyone else on the list is Overdue. */
export function personTag(person: SectionPerson): { label: string; tone: TagTone } {
  return { label: person.status === 'CRITICAL' ? 'Critical' : 'Overdue', tone: 'red' }
}

export function personDue(person: SectionPerson): string {
  return `Was due ${longDate(person.dueDate)}`
}

/** Said only when the list is cut short, so nobody takes ten names for everyone who is overdue. */
export function listNote(section: SectionOverview): string | null {
  return section.counts.overdue > section.needsAction.length ? `Showing ${section.needsAction.length} of ${section.counts.overdue} overdue` : null
}

export const EMPTY_NEEDS_ACTION = 'No one in your section is overdue.'

/** The way on to the registry: the Overdue view (with how many) when there are overdue people, the whole registry when there are none. */
export function seeAllLink(section: SectionOverview): { label: string; href: string } {
  return section.counts.overdue > 0
    ? { label: `See all ${section.counts.overdue} overdue in the registry`, href: registryPath('OVERDUE') }
    : { label: 'Open the registry', href: registryPath('ALL') }
}
