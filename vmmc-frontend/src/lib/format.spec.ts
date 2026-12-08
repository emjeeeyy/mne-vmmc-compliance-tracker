import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sectionLabel, calculateAge, csvCellText, formatBirthDate, formatFullDate, formatLogTime, toCsv, todayInManila } from './format'

describe('formatFullDate', () => {
  it('formats an ISO date as a long-form UTC date, regardless of local timezone', () => {
    expect(formatFullDate('2026-08-31')).toBe('August 31, 2026')
  })
})

describe('formatLogTime', () => {
  // Uses the local timezone (unlike formatFullDate), so only the shape is asserted here —
  // exact wall-clock time depends on where this test happens to run.
  it('formats as "MON DD, YYYY • H:MM AM/PM" in uppercase', () => {
    expect(formatLogTime('2026-05-27T23:10:00Z')).toMatch(/^[A-Z]{3} \d{1,2}, \d{4} • \d{1,2}:\d{2} (AM|PM)$/)
  })
})

describe('formatBirthDate', () => {
  it('formats an ISO date as a long-form date', () => {
    expect(formatBirthDate('2004-08-23')).toBe('August 23, 2004')
  })

  it('returns an empty string for an empty input', () => {
    expect(formatBirthDate('')).toBe('')
  })
})

describe('calculateAge', () => {
  // "Today" is pinned so this doesn't depend on the real calendar date (a real-date version of
  // this test would break every December, when "this month + 1" rolls over into next year).
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 7, 12)) // August 12, 2026
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns an empty string for an empty input', () => {
    expect(calculateAge('')).toBe('')
  })

  it('counts a full year once the birthday has passed this year', () => {
    expect(calculateAge('1996-07-01')).toBe('30') // birthday was last month
  })

  it('does not count this year until the birthday actually occurs', () => {
    expect(calculateAge('1996-09-01')).toBe('29') // birthday is next month
  })

  it('counts the birthday itself as already turned', () => {
    expect(calculateAge('1996-08-12')).toBe('30') // birthday is today
  })

  it('handles a leap-year birthday (Feb 29) without throwing', () => {
    expect(calculateAge('2000-02-29')).toBe('26')
  })
})

describe('toCsv', () => {
  it('returns an empty string for no rows', () => {
    expect(toCsv([])).toBe('')
  })

  it('builds an unquoted header row from the first row\'s keys, with quoted data cells', () => {
    const csv = toCsv([{ name: 'Jennie Kim', role: 'STAFF' }])
    expect(csv).toBe('name,role\n"Jennie Kim","STAFF"')
  })

  it('escapes embedded quotes in data cells', () => {
    const csv = toCsv([{ note: 'Says "hi", waves' }])
    expect(csv).toBe('note\n"Says ""hi"", waves"')
  })

  it('renders null/undefined values as empty strings, not "null"/"undefined"', () => {
    const csv = toCsv([{ value: null }, { value: undefined }])
    expect(csv).toBe('value\n""\n""')
  })

  it('writes a name that would run as a formula as plain text, then quotes it', () => {
    const csv = toCsv([{ name: '=HYPERLINK("https://evil.test","Open")', role: 'STAFF' }])
    expect(csv).toBe('name,role\n"\'=HYPERLINK(""https://evil.test"",""Open"")","STAFF"')
  })

  it('leaves a real negative number alone, since a number is not text', () => {
    expect(toCsv([{ daysLate: -5, offset: 0 }])).toBe('daysLate,offset\n"-5","0"')
  })
})

describe('csvCellText', () => {
  it.each([
    ['an equals sign', '=1+1'],
    ['a function call', '=cmd|\' /C calc\'!A0'],
    ['a plus sign before a name', '+SUM(A1:A9)'],
    ['a minus sign before a name', '-SUM(A1:A9)'],
    ['an at sign', '@SUM(A1:A9)'],
    ['a plus and a sum of cells', '+1+A1'],
    ['a leading tab', '\t=1+1'],
    ['a leading carriage return', '\r=1+1'],
  ])('puts an apostrophe in front of %s', (_label, text) => {
    expect(csvCellText(text)).toBe(`'${text}`)
  })

  it.each(['Ana Reyes', "Maria O'Brien", 'Oncology', '2026-12-05', 'a=b', 'Dela Cruz - Reyes', '', ' =1+1'])(
    'leaves ordinary text alone: %j',
    (text) => {
      expect(csvCellText(text)).toBe(text)
    },
  )

  it.each(['+63 917 123 4567', '+63917-123-4567', '-5', '-12.5', '(02) 8123 4567'])(
    'leaves a phone number or figure written as text readable: %s',
    (text) => {
      expect(csvCellText(text)).toBe(text)
    },
  )

  it('leaves numbers, booleans, null and undefined as they were', () => {
    expect(csvCellText(-5)).toBe('-5')
    expect(csvCellText(0)).toBe('0')
    expect(csvCellText(-1e-7)).toBe('-1e-7') // JavaScript writes a tiny negative with an exponent, which is still a number
    expect(csvCellText(true)).toBe('true')
    expect(csvCellText(null)).toBe('')
    expect(csvCellText(undefined)).toBe('')
  })
})

describe('todayInManila', () => {
  it('is the Manila day, which starts at 4 p.m. UTC', () => {
    expect(todayInManila(new Date('2026-12-04T15:59:00Z'))).toBe('2026-12-04')
    expect(todayInManila(new Date('2026-12-04T16:00:00Z'))).toBe('2026-12-05')
  })
})

describe('sectionLabel (the read-only Department field on the upload form)', () => {
  it('shows the name with its code', () => {
    expect(sectionLabel('Pulmonary Medicine', 'PUL')).toBe('Pulmonary Medicine (PUL)')
  })
  it('shows the name alone when there is no code, never empty brackets', () => {
    expect(sectionLabel('Pulmonary Medicine', null)).toBe('Pulmonary Medicine')
    expect(sectionLabel('Pulmonary Medicine', undefined)).toBe('Pulmonary Medicine')
  })
  it('shows a dash until the name is known', () => {
    expect(sectionLabel(null, 'PUL')).toBe('—')
    expect(sectionLabel(undefined, undefined)).toBe('—')
  })
})
