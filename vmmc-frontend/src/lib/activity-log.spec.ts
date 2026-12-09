import { describe, expect, it } from 'vitest'
import { toCsv } from './format'
import {
  DATA_LOG_COLUMNS,
  DATA_LOG_PREPARING,
  DATA_LOG_TIMEOUT_MS,
  STAFF_LOG_SUBTITLE,
  activityReference,
  dataLogFileName,
  dataLogReadyMessage,
  dataLogRows,
  formatAuditTimestamp,
  type ActivityLogEntry,
} from './activity-log'

const entry = (overrides: Partial<ActivityLogEntry> = {}): ActivityLogEntry => ({
  title: 'You opened a document file',
  category: 'Document Access',
  time: '2026-08-20T09:15:00Z',
  ip: '10.0.0.5',
  action: 'ACCESS',
  entityType: 'documents',
  entityRef: '904A7C',
  ...overrides,
})

describe('formatAuditTimestamp', () => {
  it('is year-month-day and a 24-hour time, in the browser\'s own clock, with leading zeros', () => {
    const local = new Date(2026, 7, 5, 9, 3, 7)
    expect(formatAuditTimestamp(local.toISOString())).toBe('2026-08-05 09:03:07')
  })
})

describe('activityReference', () => {
  it('names the kind and the short reference of what it was about', () => {
    expect(activityReference(entry())).toBe('Document Access · 904A7C')
  })

  it('is just the kind when there is no reference (a sign-in has nothing to point at)', () => {
    expect(activityReference(entry({ category: 'Logins', entityRef: null }))).toBe('Logins')
  })

  it('is a dash for an answer from an older server that sends no kind and no reference', () => {
    expect(activityReference(entry({ category: undefined, entityRef: null }))).toBe('—')
  })

  it('never shows the raw entity code, which is what the old table showed', () => {
    expect(activityReference(entry())).not.toMatch(/DOCUMENTS|ME_/)
  })
})

describe('dataLogRows', () => {
  const who = { employeeId: 'VMMC-25-0024', roleLabel: 'Staff' }

  it('has one row per entry, with plain column names a person can read in a spreadsheet', () => {
    const rows = dataLogRows([entry(), entry({ title: 'You signed in', category: 'Logins', entityRef: null, ip: null })], who)

    expect(rows).toHaveLength(2)
    expect(Object.keys(rows[0])).toEqual([...DATA_LOG_COLUMNS])
    expect(rows[0]).toMatchObject({
      User: 'VMMC-25-0024',
      Role: 'Staff',
      'What happened': 'You opened a document file',
      Kind: 'Document Access',
      Reference: '904A7C',
      'IP address': '10.0.0.5',
    })
    expect(rows[1]).toMatchObject({ 'What happened': 'You signed in', Kind: 'Logins', Reference: '', 'IP address': '' })
  })

  it('carries no audit code anywhere in the file', () => {
    const csv = toCsv(dataLogRows([entry()], who))

    expect(csv).not.toContain('ACCESS_DOCUMENTS')
    expect(csv).not.toContain('ACCESS')
    expect(csv).toContain('You opened a document file')
  })

  it('is empty for an empty log, so nothing is offered for download', () => {
    expect(dataLogRows([], who)).toEqual([])
  })

  it('leaves the kind blank rather than inventing one for an older server\'s answer', () => {
    expect(dataLogRows([entry({ category: undefined })], who)[0].Kind).toBe('')
  })
})

describe('dataLogFileName', () => {
  it('starts with the employee ID', () => {
    expect(dataLogFileName('VMMC-25-0024')).toBe('VMMC-25-0024-data-log.csv')
  })

  it('still has a name before the ID has loaded', () => {
    expect(dataLogFileName('')).toBe('my-data-log.csv')
  })
})

describe('dataLogReadyMessage', () => {
  it('says how many entries the file holds, with thousands separators', () => {
    expect(dataLogReadyMessage(4842, false)).toBe('Your data log was downloaded: 4,842 entries.')
  })

  it('says "entry" for one', () => {
    expect(dataLogReadyMessage(1, false)).toBe('Your data log was downloaded: 1 entry.')
  })

  it('says so when the file holds only the newest entries, not the whole log', () => {
    const text = dataLogReadyMessage(20000, true)
    expect(text).toContain('20,000')
    expect(text).toMatch(/newest/i)
  })
})

describe('STAFF_LOG_SUBTITLE', () => {
  it('names the three kinds the log holds, and says nothing about audit codes or an "append-only" log', () => {
    expect(STAFF_LOG_SUBTITLE).toMatch(/sign-ins/i)
    expect(STAFF_LOG_SUBTITLE).toMatch(/document/i)
    expect(STAFF_LOG_SUBTITLE).toMatch(/notifications/i)
    expect(STAFF_LOG_SUBTITLE).not.toMatch(/audit|append/i)
  })
})

describe('DATA_LOG_TIMEOUT_MS', () => {
  it('waits longer than an ordinary read\'s 10 seconds, because the server reads a long log before it answers', () => {
    expect(DATA_LOG_TIMEOUT_MS).toBeGreaterThan(10_000)
  })
})

describe('DATA_LOG_PREPARING', () => {
  it('tells the person it is working and may take a moment', () => {
    expect(DATA_LOG_PREPARING).toMatch(/preparing/i)
    expect(DATA_LOG_PREPARING).toMatch(/moment/i)
  })
})
