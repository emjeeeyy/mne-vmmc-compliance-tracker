/**
 * The signed-in person's own activity log (Profile → Activity Logs, and "Download Data Log").
 *
 * The server words each entry as a plain sentence ("You signed in") and files it under one of the paper's three kinds
 * (Logins, Document Access, Notifications). The administrator's system-wide audit trail is a different thing and still shows
 * the technical codes; it does not use this file.
 */

export interface ActivityLogEntry {
  /** A plain sentence from the server ("You signed in"). */
  title: string
  time: string
  ip: string | null
  action?: string
  entityType?: string | null
  entityRef?: string | null
  /** Logins, Document Access or Notifications. Missing from an older server, so it is optional. */
  category?: string
}

export interface ActivityLogExport {
  items: ActivityLogEntry[]
  truncated?: boolean
}

/** "2026-08-20 14:10:02" in local time, matching the mockup's audit-table format. */
export function formatAuditTimestamp(iso: string) {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** What the "Resource" cell of the person's own log shows: the kind, then the short reference of what it was about. */
export function activityReference(log: ActivityLogEntry) {
  if (log.category && log.entityRef) return `${log.category} · ${log.entityRef}`
  return log.category || log.entityRef || '—'
}

/** The line under the log's heading. It says what is in the list, so a person does not wonder where the rest of the system's
 * reads have gone: the log is the paper's three kinds, nothing else. */
export const STAFF_LOG_SUBTITLE = 'Your sign-ins, document activity and notifications, newest first'

/** The columns of the downloaded file, in order. Plain words, because the person reads this in a spreadsheet. */
export const DATA_LOG_COLUMNS = ['Date and time', 'User', 'Role', 'What happened', 'Kind', 'Reference', 'IP address'] as const

export function dataLogRows(items: ActivityLogEntry[], who: { employeeId: string; roleLabel: string }) {
  return items.map(log => ({
    'Date and time': formatAuditTimestamp(log.time),
    User: who.employeeId,
    Role: who.roleLabel,
    'What happened': log.title,
    Kind: log.category ?? '',
    Reference: log.entityRef ?? '',
    'IP address': log.ip ?? '',
  }))
}

export function dataLogFileName(employeeId: string) {
  return `${employeeId || 'my'}-data-log.csv`
}

/** Shown (and announced to a screen reader) while the server builds the file, which takes a few seconds for a long log. */
export const DATA_LOG_PREPARING = 'Preparing your data log. This can take a moment.'

/** The server answers once, up to 60 seconds. The 10-second default is for ordinary reads, and a long log takes longer. */
export const DATA_LOG_TIMEOUT_MS = 60_000

export function dataLogReadyMessage(count: number, truncated: boolean) {
  const n = count.toLocaleString('en-US')
  if (truncated) return `Your data log was downloaded with the newest ${n} entries. Older entries were left out because the log is very long.`
  return `Your data log was downloaded: ${n} ${count === 1 ? 'entry' : 'entries'}.`
}
