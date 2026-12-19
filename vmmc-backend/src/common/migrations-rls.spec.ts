import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A tripwire for HANDOFF row 41. The browser-side "public" Supabase key can read any table that has no row-level security, and a
 * table made by a migration does not get it unless that migration (or a later one) says so. The live database has it on every
 * table, but a database built fresh from `supabase/migrations/` must come out the same, so each table the migrations create has to
 * be switched on somewhere in them. This reads the scripts as text, so it names the table that was forgotten.
 */
const MIGRATIONS = join(__dirname, '..', '..', 'supabase', 'migrations');

const sql = readdirSync(MIGRATIONS)
  .filter((file) => file.endsWith('.sql'))
  .sort()
  .map((file) => readFileSync(join(MIGRATIONS, file), 'utf8').replace(/--[^\n]*/g, ''))
  .join('\n');

const NAME = String.raw`(?:public\.)?"?([a-z_][a-z0-9_]*)"?`;
const namesIn = (pattern: RegExp): string[] => [...sql.matchAll(pattern)].map((match) => match[1].toLowerCase());

const created = new Set(namesIn(new RegExp(String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?${NAME}`, 'gi')));
const dropped = new Set(namesIn(new RegExp(String.raw`drop\s+table\s+(?:if\s+exists\s+)?${NAME}`, 'gi')));
const protectedTables = new Set(
  namesIn(new RegExp(String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}\s+enable\s+row\s+level\s+security`, 'gi')),
);

describe('supabase/migrations: row-level security', () => {
  it('finds the tables the migrations create (so this test cannot pass by reading nothing)', () => {
    expect(created.size).toBeGreaterThanOrEqual(19);
    expect(created.has('employees')).toBe(true);
    expect(created.has('change_requests')).toBe(true);
  });

  it('switches row-level security on for every table a migration creates', () => {
    const missing = [...created].filter((table) => !dropped.has(table) && !protectedTables.has(table)).sort();
    expect(missing).toEqual([]);
  });
});
