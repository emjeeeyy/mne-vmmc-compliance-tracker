import type { PreciseRole } from './auth'

export interface NotificationItem {
  id: string
  status: string
  sentAt: string | null
  createdAt: string
  readAt: string | null
  eventType: 'INFORMATIONAL' | 'WARNING' | 'EXCEPTION'
  eventSubtype: string
  severity: number
  message: string
}

export const NOTIFICATIONS_READ_EVENT = 'vmmc:notifications-read'

/** How often the header bell asks the server for new notifications while the page is open and in view. */
export const NOTIFICATION_REFRESH_MS = 60_000
/** Two asks closer together than this count as one: coming back to a tab fires both "visible" and "focus". */
export const NOTIFICATION_MIN_GAP_MS = 5_000

/** Should the bell ask the server again now? A clock that moved backwards counts as "yes" rather than waiting for it. */
export function shouldRefreshNotifications(lastStartedAt: number | null, now: number, minGapMs = NOTIFICATION_MIN_GAP_MS): boolean {
  return lastStartedAt === null || now < lastStartedAt || now - lastStartedAt >= minGapMs
}

export function unreadCount(items: NotificationItem[]): number {
  return items.filter((item) => !item.readAt).length
}

/** A notice is new until it has a read time. The bell panel marks these so a glance at it does not hide what is still unread. */
export function isUnread(item: NotificationItem): boolean {
  return !item.readAt
}

/**
 * Should the bell panel offer "Mark all as read"? Yes when the server's count says something is unread (the list holds only the
 * latest few, and may not be loaded yet) or when the list on screen shows a new notice. A count that is not a positive number
 * counts as none.
 */
export function hasUnread(count: number, items: NotificationItem[] | null): boolean {
  if (count > 0) return true
  return items ? unreadCount(items) > 0 : false
}

/** What the bell panel shows. `items` is null until the messages have been fetched, which happens when it is opened. */
export function bellBody(items: NotificationItem[] | null, loadError: boolean): 'loading' | 'failed' | 'empty' | 'list' {
  if (items && items.length > 0) return 'list'
  if (loadError) return 'failed'
  return items ? 'empty' : 'loading'
}

export function notificationStyle(eventType: NotificationItem['eventType']) {
  if (eventType === 'EXCEPTION') return { bg: '#fff5f5', border: '#feb2b2', color: '#c53030' }
  if (eventType === 'WARNING') return { bg: '#fffbea', border: '#f6e05e', color: '#b7791f' }
  return { bg: '#e6f9ee', border: '#9ae6b4', color: '#008d46' }
}

/** Plain-words name for each kind of notification, so the kind is never carried by color alone. */
export const NOTIFICATION_KIND: Record<NotificationItem['eventType'], { label: string; bg: string; fg: string }> = {
  EXCEPTION: { label: 'Alert', bg: '#ffe0e3', fg: '#b42318' },
  WARNING: { label: 'Reminder', bg: '#fff0bd', fg: '#764000' },
  INFORMATIONAL: { label: 'Update', bg: '#dff3e6', fg: '#00643a' },
}

/** Where a notice can take the person to act on it. A document that was sent back leads to the Submit page, which opens with
 * that document listed at the top (its reason and a "Send again" button), so the notice does not have to carry the category.
 * An Escalation Alert depends on who reads it: a unit head acknowledges it on the dashboard, an administrator on Notifications.
 * Plain staff are never sent one, and cannot act on one, so it leads them nowhere. */
export function notificationAction(eventSubtype: string, role?: PreciseRole | null): { label: string; href: string } | null {
  if (eventSubtype === 'DOCUMENT_REJECTED') return { label: 'Send it again', href: '/upload' }
  if (eventSubtype === 'ESCALATION_NOTICE') {
    if (role === 'UNIT_HEAD') return { label: 'Review on your dashboard', href: '/dashboard' }
    if (role === 'ADMIN') return { label: 'Open escalations', href: '/notifications' }
  }
  return null
}

export function timeAgo(iso: string, now = Date.now()) {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

// ---- Admin notification log (GET /notifications/log) -------------------------------------------------------

export type LogChannel = 'IN_APP' | 'SMS' | 'EMAIL'

export interface NotificationLogEntry {
  id: string
  eventType: NotificationItem['eventType']
  eventSubtype: string
  severity: number
  message: string
  detectedAt: string
  employee: { employeeId: string; fullName: string; department: string }
  channels: { channel: LogChannel; status: string; sentAt: string | null }[]
}

const EVENT_TITLE: Record<string, string> = {
  WINDOW_OPENED: 'Clearance Window Opened',
  CLEARANCE_RECORDED: 'Clearance Recorded',
  FIRST_REMINDER: 'First Reminder: Screening Window Open',
  BIRTHDAY_DUE: 'Birthday Reminder: Clearance Due',
  WEEKLY_REMINDER: 'Weekly Reminder: Screening Pending',
  OVERDUE_REMINDER: 'Weekly Reminder: Clearance Overdue',
  SLA_BREACH: 'Overdue Notice: Birth-Month APE',
  THREE_MONTH_HR_NOTICE: '3-Month Notice',
  CLINICAL_ALERT: 'Clinical Alert: Result Needs Review',
  PEP_FOLLOWUP_MISSED: 'Missed PEP Follow-up',
  IMMUNIZATION_OVERDUE: 'Immunization Dose Overdue',
  DOCUMENT_REJECTED: 'Document Needs Re-upload',
  MANUAL_REMINDER: 'Manual Reminder from TB DOTS',
  CHANGE_REQUEST_APPROVED: 'Change Request Approved',
  CHANGE_REQUEST_REJECTED: 'Change Request Not Approved',
  ESCALATION_NOTICE: 'Escalation Alert',
  CRITICAL_CASE_CLOSED: 'Clinical Follow-up Closed',
  HEPB_TITER_APPROVED: 'Hep B Titer Approved',
  HEPB_TITER_FOLLOW_UP: 'Hep B Titer Follow-up Needed',
  IMMUNIZATION_APPROVED: 'Immunization Record Approved',
}

export function eventTitle(subtype: string): string {
  return EVENT_TITLE[subtype] ?? subtype.toLowerCase().split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
}

const CHANNEL_NAME: Record<LogChannel, string> = { IN_APP: 'In-app', SMS: 'SMS', EMAIL: 'Email' }

function joinNames(channels: LogChannel[]): string {
  const names = channels.map((c) => CHANNEL_NAME[c])
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`
}

export type DeliveryTone = 'ok' | 'warn' | 'bad' | 'none'

/** What actually happened to a dispatched event, in words. The mockup's pill says "Sent via SMS & Email", but the
 * system's real outcomes include SMS that was only logged (no gateway key configured) and email that failed, and
 * saying "sent" for those would be false. */
export function deliverySummary(channels: NotificationLogEntry['channels']): { label: string; tone: DeliveryTone } {
  if (channels.length === 0) return { label: 'Not dispatched', tone: 'none' }
  const by = (status: string) => channels.filter((c) => c.status === status).map((c) => c.channel)
  const sent = by('SENT')
  const logged = by('LOGGED')
  const failed = by('FAILED')
  const skipped = by('SKIPPED') // a text not attempted because the person has no number: not a failure
  const other = channels.filter((c) => !['SENT', 'LOGGED', 'FAILED', 'SKIPPED'].includes(c.status)).map((c) => c.channel)
  const parts: string[] = []
  if (sent.length) parts.push(`Sent via ${joinNames(sent)}`)
  if (logged.length) parts.push(`${joinNames(logged)} logged only`)
  if (failed.length) parts.push(`${joinNames(failed)} failed`)
  if (skipped.length) parts.push(`${joinNames(skipped)} skipped, no number on file`)
  if (other.length) parts.push(`${joinNames(other)} pending`)
  return { label: parts.join(' · '), tone: failed.length ? 'bad' : logged.length || skipped.length || other.length ? 'warn' : 'ok' }
}

/** "2026-10-19 16:00", in Philippine time (the hospital's clock), whatever the viewer's own time zone. */
export function formatStamp(iso: string): string {
  return new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}
