import { describe, expect, it } from 'vitest'
import { NOTIFICATION_MIN_GAP_MS, NOTIFICATION_REFRESH_MS, bellBody, deliverySummary, eventTitle, formatStamp, hasUnread, isUnread, notificationAction, shouldRefreshNotifications, timeAgo, unreadCount, type NotificationItem, type NotificationLogEntry } from './notifications'

describe('notificationAction — only a sent-back document and an escalation have somewhere to go', () => {
  it('a rejected document leads to the Submit page, whoever reads it', () => {
    expect(notificationAction('DOCUMENT_REJECTED')).toEqual({ label: 'Send it again', href: '/upload' })
    for (const role of ['STAFF', 'UNIT_HEAD', 'ADMIN', null] as const) {
      expect(notificationAction('DOCUMENT_REJECTED', role)).toEqual({ label: 'Send it again', href: '/upload' })
    }
  })

  it.each(['SLA_BREACH', 'FIRST_REMINDER', 'CLEARANCE_RECORDED', 'ESCALATION_NOTICE', 'HEPB_TITER_APPROVED', ''])('%s has no action when nobody says who is reading', (subtype) => {
    expect(notificationAction(subtype)).toBeNull()
  })

  it.each(['SLA_BREACH', 'FIRST_REMINDER', 'CLEARANCE_RECORDED', 'HEPB_TITER_APPROVED', ''])('%s has no action for any role either', (subtype) => {
    for (const role of ['STAFF', 'UNIT_HEAD', 'ADMIN'] as const) expect(notificationAction(subtype, role)).toBeNull()
  })

  it("an Escalation Alert leads a unit head to the dashboard, where it is acknowledged", () => {
    expect(notificationAction('ESCALATION_NOTICE', 'UNIT_HEAD')).toEqual({ label: 'Review on your dashboard', href: '/dashboard' })
  })

  it("an Escalation Alert leads an administrator to Notifications, where the escalations are listed", () => {
    expect(notificationAction('ESCALATION_NOTICE', 'ADMIN')).toEqual({ label: 'Open escalations', href: '/notifications' })
  })

  it('an Escalation Alert leads plain staff nowhere: they cannot act on one', () => {
    expect(notificationAction('ESCALATION_NOTICE', 'STAFF')).toBeNull()
    expect(notificationAction('ESCALATION_NOTICE', null)).toBeNull()
  })
})

describe('timeAgo', () => {
  const now = Date.parse('2026-10-22T12:00:00Z')
  it.each([
    ['2026-10-22T11:59:40Z', 'Just now'],
    ['2026-10-22T11:15:00Z', '45m ago'],
    ['2026-10-22T07:00:00Z', '5h ago'],
    ['2026-10-19T12:00:00Z', '3d ago'],
  ])('%s -> %s', (iso, expected) => expect(timeAgo(iso, now)).toBe(expected))
})

describe('shouldRefreshNotifications — the header bell asks again, but never twice in a burst', () => {
  const t0 = 1_000_000
  it('asks the first time', () => {
    expect(shouldRefreshNotifications(null, t0)).toBe(true)
    // Even on a very small clock value (null must not be read as time 0, which would look like "asked just now").
    expect(shouldRefreshNotifications(null, 1_000)).toBe(true)
  })
  it('does not ask again within the gap (coming back to a tab fires both "visible" and "focus")', () => {
    expect(shouldRefreshNotifications(t0, t0 + 1)).toBe(false)
    expect(shouldRefreshNotifications(t0, t0 + NOTIFICATION_MIN_GAP_MS - 1)).toBe(false)
  })
  it('asks again once the gap has passed, exactly at the gap included', () => {
    expect(shouldRefreshNotifications(t0, t0 + NOTIFICATION_MIN_GAP_MS)).toBe(true)
    expect(shouldRefreshNotifications(t0, t0 + 60_000)).toBe(true)
  })
  it('asks when the clock went backwards, rather than waiting for it to catch up', () => {
    expect(shouldRefreshNotifications(t0, t0 - 10_000)).toBe(true)
  })
  it('takes the gap as a parameter', () => {
    expect(shouldRefreshNotifications(t0, t0 + 400, 500)).toBe(false)
    expect(shouldRefreshNotifications(t0, t0 + 500, 500)).toBe(true)
  })
  it('the timer is about once a minute, and the gap is shorter than the timer', () => {
    expect(NOTIFICATION_REFRESH_MS).toBe(60_000)
    expect(NOTIFICATION_MIN_GAP_MS).toBeLessThan(NOTIFICATION_REFRESH_MS)
  })
})

describe('unreadCount', () => {
  const item = (id: string, readAt: string | null): NotificationItem => ({
    id, status: 'SENT', sentAt: null, createdAt: '2026-12-01T00:00:00Z', readAt, eventType: 'INFORMATIONAL', eventSubtype: 'X', severity: 1, message: 'm',
  })
  it('counts only the notices that have not been read', () => {
    expect(unreadCount([item('a', null), item('b', '2026-12-02T00:00:00Z'), item('c', null)])).toBe(2)
  })
  it('is zero for an empty list or when everything is read', () => {
    expect(unreadCount([])).toBe(0)
    expect(unreadCount([item('a', '2026-12-02T00:00:00Z')])).toBe(0)
  })
})

describe('isUnread and hasUnread: what the bell marks as new and when it offers "Mark all as read"', () => {
  const item = (id: string, readAt: string | null): NotificationItem => ({
    id, status: 'SENT', sentAt: null, createdAt: '2026-12-01T00:00:00Z', readAt, eventType: 'INFORMATIONAL', eventSubtype: 'X', severity: 1, message: 'm',
  })
  it('a notice is new until it has a read time', () => {
    expect(isUnread(item('a', null))).toBe(true)
    expect(isUnread(item('a', '2026-12-02T00:00:00Z'))).toBe(false)
  })
  it('offers the button when the server counts unread notices, even before the list has loaded', () => {
    expect(hasUnread(3, null)).toBe(true)
    expect(hasUnread(1, [])).toBe(true)
  })
  it('offers the button when the list shows a new notice even if the count has not caught up', () => {
    expect(hasUnread(0, [item('a', '2026-12-02T00:00:00Z'), item('b', null)])).toBe(true)
  })
  it('hides the button when nothing is unread: no count, and a list that is empty, not loaded or all read', () => {
    expect(hasUnread(0, null)).toBe(false)
    expect(hasUnread(0, [])).toBe(false)
    expect(hasUnread(0, [item('a', '2026-12-02T00:00:00Z')])).toBe(false)
  })
  it('a count that is not a positive number never offers the button', () => {
    expect(hasUnread(-1, null)).toBe(false)
    expect(hasUnread(Number.NaN, null)).toBe(false)
  })
})

const ch = (channel: 'IN_APP' | 'SMS' | 'EMAIL', status: string): NotificationLogEntry['channels'][number] => ({ channel, status, sentAt: null })

describe('deliverySummary — says what really happened, never "sent" for a logged or failed channel', () => {
  it('everything delivered', () => {
    expect(deliverySummary([ch('IN_APP', 'SENT'), ch('SMS', 'SENT'), ch('EMAIL', 'SENT')])).toEqual({ label: 'Sent via In-app, SMS & Email', tone: 'ok' })
  })
  it('in-app only (an informational event) is fine, not a failure', () => {
    expect(deliverySummary([ch('IN_APP', 'SENT')])).toEqual({ label: 'Sent via In-app', tone: 'ok' })
  })
  it('SMS that was only logged (no gateway configured) is called out, not counted as sent', () => {
    expect(deliverySummary([ch('IN_APP', 'SENT'), ch('SMS', 'LOGGED'), ch('EMAIL', 'SENT')])).toEqual({ label: 'Sent via In-app & Email · SMS logged only', tone: 'warn' })
  })
  it('a failed channel makes the whole summary a failure and is named', () => {
    expect(deliverySummary([ch('IN_APP', 'SENT'), ch('SMS', 'LOGGED'), ch('EMAIL', 'FAILED')])).toEqual({ label: 'Sent via In-app · SMS logged only · Email failed', tone: 'bad' })
    expect(deliverySummary([ch('IN_APP', 'SENT'), ch('SMS', 'FAILED'), ch('EMAIL', 'FAILED')]).label).toBe('Sent via In-app · SMS & Email failed')
  })
  it('a text skipped because there is no number on file is amber and says so, not called a failure', () => {
    expect(deliverySummary([ch('IN_APP', 'SENT'), ch('SMS', 'SKIPPED'), ch('EMAIL', 'SENT')])).toEqual({ label: 'Sent via In-app & Email · SMS skipped, no number on file', tone: 'warn' })
  })
  it('a skipped text never hides a real failure beside it', () => {
    expect(deliverySummary([ch('IN_APP', 'SENT'), ch('SMS', 'SKIPPED'), ch('EMAIL', 'FAILED')])).toEqual({ label: 'Sent via In-app · Email failed · SMS skipped, no number on file', tone: 'bad' })
  })
  it('an unknown status is shown as pending (warn), and no channels at all is "Not dispatched"', () => {
    expect(deliverySummary([ch('EMAIL', 'QUEUED')])).toEqual({ label: 'Email pending', tone: 'warn' })
    expect(deliverySummary([])).toEqual({ label: 'Not dispatched', tone: 'none' })
  })
})

describe('eventTitle', () => {
  it('names every real event subtype', () => {
    expect(eventTitle('SLA_BREACH')).toBe('Overdue Notice: Birth-Month APE')
    expect(eventTitle('WEEKLY_REMINDER')).toBe('Weekly Reminder: Screening Pending')
    expect(eventTitle('OVERDUE_REMINDER')).toBe('Weekly Reminder: Clearance Overdue')
    expect(eventTitle('THREE_MONTH_HR_NOTICE')).toBe('3-Month Notice') // it is not three months overdue; no office is named (the admin role is just "the administrator")
  })
  it('names the two change-request decisions', () => {
    expect(eventTitle('CHANGE_REQUEST_APPROVED')).toBe('Change Request Approved')
    expect(eventTitle('CRITICAL_CASE_CLOSED')).toBe('Clinical Follow-up Closed')
    expect(eventTitle('CHANGE_REQUEST_REJECTED')).toBe('Change Request Not Approved')
  })
  it('names the alert the unit head and administrators get when an escalation opens', () => {
    expect(eventTitle('ESCALATION_NOTICE')).toBe('Escalation Alert')
  })
  it('names the two Hep B titer notices, so the bell does not show the fallback "Hepb Titer ..."', () => {
    expect(eventTitle('HEPB_TITER_APPROVED')).toBe('Hep B Titer Approved')
    expect(eventTitle('HEPB_TITER_FOLLOW_UP')).toBe('Hep B Titer Follow-up Needed')
  })

  it('names the immunization approval notice, so the bell does not show the fallback "Immunization Approved" spelling of the code', () => {
    expect(eventTitle('IMMUNIZATION_APPROVED')).toBe('Immunization Record Approved')
  })
  it('names the manual reminder after the program, not an office the client has not confirmed', () => {
    expect(eventTitle('MANUAL_REMINDER')).toBe('Manual Reminder from TB DOTS')
  })
  it('falls back to a readable name for a subtype added later', () => expect(eventTitle('NEW_THING_HAPPENED')).toBe('New Thing Happened'))
})

describe('formatStamp', () => {
  it("formats in Philippine time regardless of the viewer's zone", () => {
    expect(formatStamp('2026-08-20T06:05:00Z')).toBe('2026-08-20 14:05')
    expect(formatStamp('2026-08-20T17:30:00Z')).toBe('2026-08-21 01:30') // crosses midnight in Manila
  })
})

describe('bellBody: what the bell panel shows', () => {
  const one = [{ id: 'n1' }] as NotificationItem[]
  it('says it is loading before the messages arrive, never "no notifications"', () => {
    expect(bellBody(null, false)).toBe('loading')
  })
  it('says it could not load when there is nothing to show and the ask failed', () => {
    expect(bellBody(null, true)).toBe('failed')
    expect(bellBody([], true)).toBe('failed')
  })
  it('says there are none only when the server said so', () => {
    expect(bellBody([], false)).toBe('empty')
  })
  it('keeps showing what it has, even if refreshing it failed', () => {
    expect(bellBody(one, false)).toBe('list')
    expect(bellBody(one, true)).toBe('list')
  })
})
