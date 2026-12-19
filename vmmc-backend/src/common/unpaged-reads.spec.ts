import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * A tripwire for HANDOFF row 34. The database answers at most 1,000 rows to one request and says nothing when it cuts, so a list
 * read of a table that can grow past that must go through `readPages` (common/read-pages.ts), or be bounded some other way.
 * The in-memory test database cuts at 1,000 too, but only a test that loads more than 1,000 rows can notice; this reads the
 * source instead, so a new unpaged read of one of these tables fails here, with the file named.
 *
 * It is text matching, not proof. A read counts as bounded when its statement has `.single()`, `.maybeSingle()`, `.limit()`,
 * `.range()`, is a count (`head: true`), is for one person or record (`.eq('employee_id' | 'id' | ...)`), or sits inside
 * `readPages`. Anything else must be listed below with the reason it is safe. Adding to the list is a decision to write down.
 */
const GROWS: string[] = [
  'immunizations',
  'documents',
  'events',
  'pep_logs',
  'pre_employment',
  'notifications',
  'escalations',
  'audit_logs',
  'compliance_records',
];

const ONE_PERSON_OR_RECORD = /\.eq\(\s*'(employee_id|id|document_id|compliance_record_id|actor_id)'/;

/** `file|table` -> how many such reads the file has, and why each is safe. A count that no longer matches fails the test. */
const ALLOWED: Record<string, { count: number; why: string }> = {
  'audit-trail/audit-trail.service.ts|audit_logs': { count: 1, why: 'the limit is added to the built query a few lines later (one page of the trail)' },
  'monitoring/monitoring.service.ts|audit_logs': { count: 1, why: 'the last scan only: limit 1 is added to the built query a few lines later' },
  'common/open-cases.ts|compliance_records': { count: 1, why: 'only records with an open Critical case: a handful' },
  'compliance/compliance-record.service.ts|compliance_records': { count: 1, why: 'the records of a short list of people given by the caller' },
  'compliance/compliance-record.service.ts|documents': { count: 1, why: 'the approved exams of the records on the page: at most one per person' },
  'dashboard/dashboard.service.ts|documents': { count: 1, why: 'the upload day of this year\'s cleared exams, asked for by id in chunks of 100: a chunk can never return more than 100 rows' },
  'dashboard/dashboard.service.ts|events': { count: 1, why: 'the reminders of the few people on the follow-up list' },
  'documents/documents.service.ts|documents': { count: 1, why: 'the review queue holds only uploads still waiting for a decision' },
  'monitoring/clinical-case.service.ts|documents': { count: 1, why: 'the exams of one person\'s records' },
  'registry/registry.service.ts|events': { count: 1, why: 'Critical-case closures since last January: a few' },
  'reports/reports.service.ts|compliance_records': { count: 1, why: 'one year\'s record for each person of one department: at most one per person' },
  'reports/reports.service.ts|pep_logs': { count: 1, why: 'the exposure logs of one department\'s people' },
  'tracking/pep-logs.service.ts|pep_logs': { count: 1, why: 'only exposures still open with a follow-up date that has passed' },
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.ts$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name) ? [path] : [];
  });
}

/** Every read of a growing table that is not bounded, as `file|table`, once per read. */
function unboundedReads(root: string): string[] {
  const found: string[] = [];
  for (const file of sourceFiles(root)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/\.from\(\s*'([a-z_]+)'\s*\)/g)) {
      const table = match[1];
      if (!GROWS.includes(table)) continue;
      const start = match.index ?? 0;
      const end = text.indexOf(';', start);
      const statement = text.slice(start, end < 0 ? start + 1800 : Math.min(end, start + 1800));
      if (!/\.select\(/.test(statement) || /\.(insert|update|upsert|delete)\(/.test(statement)) continue;
      if (/\.(single|maybeSingle|limit|range)\(/.test(statement)) continue;
      if (/head:\s*true/.test(statement) || ONE_PERSON_OR_RECORD.test(statement)) continue;
      if (/readPages/.test(text.slice(Math.max(0, start - 250), start))) continue;
      found.push(`${relative(root, file).replace(/\\/g, '/')}|${table}`);
    }
  }
  return found;
}

describe('list reads of tables that can grow past the 1,000 rows the database answers at once', () => {
  const found = unboundedReads(join(__dirname, '..'));
  const counts = found.reduce<Record<string, number>>((all, key) => ({ ...all, [key]: (all[key] ?? 0) + 1 }), {});

  it('are paged with readPages, or listed here with the reason they are safe', () => {
    const unexplained = Object.entries(counts)
      .filter(([key, count]) => count > (ALLOWED[key]?.count ?? 0))
      .map(([key, count]) => `${key} (${count} read${count === 1 ? '' : 's'}, ${ALLOWED[key]?.count ?? 0} allowed)`);

    expect(unexplained).toEqual([]);
  });

  it('keeps no entry for a read that has since been paged or removed', () => {
    const stale = Object.entries(ALLOWED)
      .filter(([key, { count }]) => (counts[key] ?? 0) !== count)
      .map(([key, { count }]) => `${key} (allowed ${count}, found ${counts[key] ?? 0})`);

    expect(stale).toEqual([]);
  });
});
