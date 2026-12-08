import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { daysFromTo, manilaDayStart, manilaHour, manilaYear, todayInManila } from './manila-date';

describe('Manila calendar days', () => {
  it('is already the next day at 16:00 UTC, which is midnight in Manila', () => {
    expect(todayInManila(new Date('2026-12-31T15:59:59.999Z'))).toBe('2026-12-31');
    expect(todayInManila(new Date('2026-12-31T16:00:00.000Z'))).toBe('2027-01-01');
  });

  it('takes the new year at Manila midnight, not eight hours later', () => {
    expect(manilaYear(new Date('2026-12-31T15:59:59Z'))).toBe(2026);
    expect(manilaYear(new Date('2026-12-31T16:00:00Z'))).toBe(2027);
  });

  it('counts whole calendar days between two dates, across months and a leap day', () => {
    expect(daysFromTo('2026-06-30', '2026-06-30')).toBe(0);
    expect(daysFromTo('2026-06-20', '2026-06-30')).toBe(10);
    expect(daysFromTo('2026-07-01', '2026-06-30')).toBe(-1);
    expect(daysFromTo('2028-02-28', '2028-03-01')).toBe(2);
  });

  it('gives the hour of the day in Manila', () => {
    expect(manilaHour(new Date('2026-12-07T16:00:00Z'))).toBe(0);
    expect(manilaHour(new Date('2026-12-07T23:59:00Z'))).toBe(7);
    expect(manilaHour(new Date('2026-12-08T00:00:00Z'))).toBe(8);
    expect(manilaHour(new Date('2026-12-08T15:00:00Z'))).toBe(23);
  });

  it('gives the moment a Manila day starts, for filtering stored times', () => {
    expect(manilaDayStart('2027-01-01')).toBe('2026-12-31T16:00:00.000Z');
  });
});

// The server clock runs on UTC, which is still "yesterday" until 8 a.m. in Manila. These are the ways that slipped in before.
describe('no server code works out "today" or "this year" from the UTC clock', () => {
  const src = join(__dirname, '..');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === 'test-utils' ? [] : files(path);
      return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
    });

  const FORBIDDEN: [string, RegExp][] = [
    ['today as a UTC date', /new Date\(\)\.toISOString\(\)\.slice\(0, ?10\)/],
    ['today as a UTC date', /\btoday\.toISOString\(\)\.slice\(0, ?10\)/],
    ['this year from the server clock', /new Date\(\)\.get(UTC)?FullYear\(\)/],
    ['this month from the UTC clock', /\bnow\.getUTC(FullYear|Month)\(\)/],
    ['the start of today in UTC', /setUTCHours\(0, ?0, ?0, ?0\)/],
    ['days late counted from the UTC clock', /Date\.now\(\) - new Date\([\w.]*due_date\)/],
  ];

  it('finds none of those patterns', () => {
    const found = files(src).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return FORBIDDEN.filter(([, pattern]) => pattern.test(text)).map(([what]) => `${relative(src, file)}: ${what}`);
    });
    expect(found).toEqual([]);
  });
});
