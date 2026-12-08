export function formatFullDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

export function formatBirthDate(isoDate: string) {
  if (!isoDate) return ''
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
}

export function calculateAge(isoDate: string) {
  if (!isoDate) return ''
  const birth = new Date(`${isoDate}T00:00:00`)
  const today = new Date()
  let age = today.getFullYear() - birth.getFullYear()
  const hasHadBirthdayThisYear = today.getMonth() > birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() >= birth.getDate())
  if (!hasHadBirthdayThisYear) age -= 1
  return String(age)
}

export function formatLogTime(iso: string) {
  const date = new Date(iso)
  const datePart = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  const timePart = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${datePart} • ${timePart}`.toUpperCase()
}

/** A text cell that starts with one of these is run as a formula when the file is opened in Excel or Sheets (CSV formula
 * injection): `=HYPERLINK(...)`, `+cmd|...`, `-2+3`, `@SUM(...)`, and a leading tab or carriage return. */
const FORMULA_START = /^[=+\-@\t\r]/
/** A phone number or a negative figure written as text ("+63 917 123 4567", "-5"). It holds only digits and separators, so
 * it cannot call anything, and it should stay readable instead of gaining a quote mark. */
const PLAIN_NUMBER = /^[+-]?\d[\d\s().-]*$/

/** What a cell shows. Text that could run as a formula gets a leading apostrophe, which makes the spreadsheet treat it as
 * plain text. Real numbers are not text, so a negative lead time is left alone. A person can set their own name, and an
 * administrator opens these files, so a name like `=HYPERLINK("https://evil.test","Open")` must arrive as text. */
export function csvCellText(v: unknown): string {
  const text = String(v ?? '')
  if (typeof v !== 'string') return text
  return FORMULA_START.test(text) && !PLAIN_NUMBER.test(text) ? `'${text}` : text
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return ''
  const headers = Object.keys(rows[0])
  const escape = (v: unknown) => `"${csvCellText(v).replace(/"/g, '""')}"`
  return [headers.join(','), ...rows.map(row => headers.map(h => escape(row[h])).join(','))].join('\n')
}

/** Today's date as YYYY-MM-DD in the Philippines, where the hospital is. `toISOString()` gives the UTC day, which is still
 * "yesterday" until 8 a.m. in Manila, so a date field capped at it would refuse today's date early in the morning. */
export function todayInManila(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/** "Pulmonary Medicine (PUL)", the name alone without a code, or a dash while the name is not known. */
export function sectionLabel(name: string | null | undefined, code: string | null | undefined): string {
  if (!name) return '—'
  return code ? `${name} (${code})` : name
}
