import { formatFullDate, todayInManila } from './format'

/** Where the person stands this year, as the server decides it (`vmmc-backend/src/dashboard/clearance-status.ts`). The two
 * repos share no code, so keep this shape equal to the server's by hand. */
export interface ClearanceStatus {
  state: 'CLINICAL_REVIEW' | 'CLEARED' | 'OVERDUE' | 'WAITING_REVIEW' | 'SENT_BACK' | 'DUE_SOON' | 'NOT_DUE' | 'NO_SCHEDULE'
  cycleYear: number
  dueDate: string | null
  windowOpenDate: string | null
  nextDueDate: string | null
  daysLeft: number | null
  submission: 'NONE' | 'PENDING' | 'REJECTED'
  sentOn: string | null
  reason: string | null
}

/** The paper's traffic light (green compliant, yellow upcoming, red breached), plus grey where nothing is due yet. */
export type Tone = 'green' | 'yellow' | 'red' | 'grey'

export interface ClearanceCard {
  /** Null when the server is too old to say. */
  chip: string | null
  tone: Tone
  cycleYear: number
  dateLabel: string
  date: string | null
  message: string
  reason: string | null
}

const DEADLINE = 'Annual Physical Exam Deadline'
const SEND = 'Send your chest X-ray result.'
const SEND_AGAIN = 'Your result was sent back. Please send it again.'

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`

const monthName = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })

const CHIPS: Record<ClearanceStatus['state'], [string, Tone]> = {
  CLINICAL_REVIEW: ['Under clinical review', 'red'],
  CLEARED: ['Cleared', 'green'],
  OVERDUE: ['Overdue', 'red'],
  WAITING_REVIEW: ['Waiting for review', 'yellow'],
  SENT_BACK: ['Sent back', 'yellow'],
  DUE_SOON: ['Due soon', 'yellow'],
  NOT_DUE: ['Not due yet', 'grey'],
  NO_SCHEDULE: ['No schedule yet', 'grey'],
}

function message(c: ClearanceStatus): string {
  const sent = c.sentOn ? `You sent your result on ${formatFullDate(c.sentOn)}.` : 'You sent your result.'
  switch (c.state) {
    case 'CLINICAL_REVIEW':
      return 'Your result is under clinical review. Please contact TB DOTS.'
    case 'CLEARED':
      return c.dueDate ? `Cleared for this cycle (Birth-Month ${monthName(c.dueDate)} Schedule).` : 'Cleared for this cycle.'
    case 'OVERDUE': {
      const late = c.daysLeft !== null && c.daysLeft < 0 ? `Overdue by ${days(-c.daysLeft)}.` : 'Overdue.'
      if (c.submission === 'PENDING') return `${late} ${sent} It is waiting for review.`
      return `${late} ${c.submission === 'REJECTED' ? SEND_AGAIN : SEND}`
    }
    case 'WAITING_REVIEW':
      return `${sent} Nothing to do until it is reviewed.`
    case 'SENT_BACK':
      return SEND_AGAIN
    case 'DUE_SOON':
      return `${c.daysLeft ? `${days(c.daysLeft)} left.` : 'Due today.'} ${SEND}`
    case 'NOT_DUE':
      return c.windowOpenDate ? `Nothing is due yet. Reminders start on ${formatFullDate(c.windowOpenDate)}.` : 'Nothing is due yet.'
    case 'NO_SCHEDULE':
      return 'Your screening schedule is not set up yet. Please speak with an administrator.'
  }
}

/** What the status card says. `fallbackDueDate` is all an older server can offer. */
export function clearanceCard(status: ClearanceStatus | undefined, fallbackDueDate: string | null): ClearanceCard {
  if (!status) {
    const year = Number((fallbackDueDate ?? todayInManila()).slice(0, 4))
    return { chip: null, tone: 'grey', cycleYear: year, dateLabel: DEADLINE, date: fallbackDueDate, message: '', reason: null }
  }
  const [chip, tone] = CHIPS[status.state]
  const cleared = status.state === 'CLEARED' && status.nextDueDate !== null
  return {
    chip,
    tone,
    cycleYear: status.cycleYear,
    dateLabel: cleared ? 'Next Screening Due' : DEADLINE,
    date: cleared ? status.nextDueDate : status.dueDate,
    message: message(status),
    reason: status.reason,
  }
}

/** Whether "Submit Missing Document" has anything to offer. An older server does not say, so the button stays. */
export function somethingToSend(items: { canSubmit?: boolean }[]): boolean {
  return items.some((item) => item.canSubmit !== false)
}

/** What the person still has to do or watch, from the same three rows as "My Screening Progress". */
export function pendingRequirements(
  items: { key: string; label: string; status: 'VERIFIED' | 'DUE' | 'MISSING'; detail: string | null; followUp?: boolean }[],
): { key: string; label: string; note: string }[] {
  return items
    .filter((item) => item.status !== 'VERIFIED' || item.followUp === true)
    .map((item) => ({
      key: item.key,
      label: item.label,
      note: item.followUp === true ? 'Follow-up needed. Speak with an administrator or your physician.' : (item.detail ?? 'Needed'),
    }))
}
