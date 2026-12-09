import { randomUUID } from 'crypto';

/**
 * A small, stateful stand-in for the Supabase client, for tests that run several real services against ONE database and
 * check what ends up in it (src/golden-path.spec.ts). It is the opposite of `supabase-chain-mock.ts`: that one hands back
 * a scripted answer per call, so a test only works while the code makes exactly those calls in that order; this one keeps
 * real rows, so a test can say "the staff member uploads, the admin approves, the record is cleared" and the services
 * decide for themselves which queries to run.
 *
 * It copies the parts of the database that matter to a flow, and refuses the rest loudly instead of guessing:
 *  - rows live in memory per table, with the same columns, defaults and unique rules as the real schema
 *    (supabase/migrations); a column the table does not have is an error, like the real one (42703);
 *  - the query methods the services use: select / insert / upsert / update / delete, eq neq in is gt gte lt lte not-in or,
 *    order, limit, range, single, maybeSingle, `col->>key` on a JSON column, and embedded selects (`employees!fk ( ... )`,
 *    `x!inner ( ... )`) with filters on the embedded table (`.eq('compliance_records.cycle_year', 2026)`);
 *  - a unique violation answers { code: '23505' } exactly as the real database does, which the services rely on;
 *  - storage: upload and signed links, kept in memory.
 * Anything else throws "not supported", so a test that starts using a new query shows up as a clear failure here, not as a
 * silently wrong answer. What it cannot show: whether the REAL database accepts a query (a wrong foreign-key hint, a policy,
 * a trigger). The real-database run is the manual checklist in docs/HANDOFF.md.
 */

/** supabase/config.toml, max_rows. */
const MAX_ROWS_PER_REQUEST = 1000;

type Row = Record<string, unknown>;
interface DbError {
  code: string;
  message: string;
}
interface Result {
  data: unknown;
  error: DbError | null;
}

interface UniqueRule {
  name: string;
  columns: string[];
  when?: (row: Row) => boolean;
  /** For an index on an expression (lower(...)): how a column is tidied before two rows are compared. */
  normalise?: Record<string, (value: unknown) => unknown>;
}
interface TableSpec {
  columns: string[];
  defaults?: () => Row;
  unique?: UniqueRule[];
}

const now = () => new Date().toISOString();

/** The one-shot events the real database lets a record have once (migration 20261203000000_event_one_shot_unique.sql). */
const ONE_SHOT_EVENTS = [
  'FIRST_REMINDER',
  'BIRTHDAY_DUE',
  'SLA_BREACH',
  'THREE_MONTH_HR_NOTICE',
  'CLEARANCE_RECORDED',
];

/** Mirrors supabase/migrations. When a migration adds a column a service now uses, add it here too. */
const TABLES: Record<string, TableSpec> = {
  departments: {
    columns: ['id', 'name', 'code', 'unit_head_id', 'created_at'],
  },
  employees: {
    columns: [
      'id',
      'auth_user_id',
      'employee_id',
      'full_name',
      'job_title',
      'email',
      'phone',
      'role',
      'department_id',
      'birth_date',
      'date_hired',
      'employment_status',
      'pin_hash',
      'created_at',
      'updated_at',
      'privacy_settings',
      'must_change_password',
      'two_factor_enabled',
    ],
    defaults: () => ({
      role: 'STAFF',
      employment_status: 'ACTIVE',
      job_title: null,
      phone: null,
      created_at: now(),
    }),
    unique: [
      { name: 'employees_employee_id_key', columns: ['employee_id'] },
      { name: 'employees_email_key', columns: ['email'] },
    ],
  },
  sla_definitions: {
    columns: [
      'id',
      'name',
      'tracking_type',
      'first_reminder_days_before_birthday',
      'weekly_reminder',
      'recurrence',
      'target_rate',
      'active',
      'weekly_reminder_interval_days',
    ],
    defaults: () => ({
      first_reminder_days_before_birthday: 14,
      weekly_reminder: true,
      recurrence: 'ANNUAL',
      target_rate: 0.95,
      active: true,
      weekly_reminder_interval_days: 7,
    }),
  },
  compliance_records: {
    columns: [
      'id',
      'employee_id',
      'sla_definition_id',
      'cycle_year',
      'birthday_date',
      'window_open_date',
      'due_date',
      'status',
      'clinical_status',
      'cleared_at',
      'lead_time_days',
      'approved_document_id',
      'created_at',
      'updated_at',
    ],
    defaults: () => ({
      status: 'PENDING',
      clinical_status: 'PENDING',
      cleared_at: null,
      lead_time_days: null,
      approved_document_id: null,
      created_at: now(),
      updated_at: now(),
    }),
    unique: [
      {
        name: 'compliance_records_employee_id_sla_definition_id_cycle_year_key',
        columns: ['employee_id', 'sla_definition_id', 'cycle_year'],
      },
    ],
  },
  documents: {
    columns: [
      'id',
      'employee_id',
      'compliance_record_id',
      'idempotency_key',
      'storage_path',
      'file_type',
      'file_size_bytes',
      'doc_type',
      'cxr_result',
      'genexpert_result',
      'titer_result',
      'exam_date',
      'review_status',
      'reviewed_by',
      'reviewed_at',
      'rejection_reason',
      'signature_id',
      'uploaded_at',
      'title',
      'facility_name',
      'notes',
      'review_notes',
    ],
    defaults: () => ({
      compliance_record_id: null,
      idempotency_key: null,
      cxr_result: 'NOT_APPLICABLE',
      genexpert_result: 'NOT_APPLICABLE',
      titer_result: 'NOT_APPLICABLE',
      exam_date: null,
      review_status: 'PENDING',
      reviewed_by: null,
      reviewed_at: null,
      rejection_reason: null,
      signature_id: null,
      uploaded_at: now(),
      title: null,
      facility_name: null,
      notes: null,
      review_notes: null,
    }),
    unique: [
      { name: 'documents_idempotency_key_key', columns: ['idempotency_key'] },
    ],
  },
  events: {
    columns: [
      'id',
      'employee_id',
      'compliance_record_id',
      'event_type',
      'event_subtype',
      'severity',
      'message',
      'source',
      'payload',
      'detected_at',
    ],
    defaults: () => ({
      compliance_record_id: null,
      severity: 0,
      source: 'monitoring-engine',
      payload: null,
      detected_at: now(),
    }),
    unique: [
      {
        name: 'events_one_shot_per_record_idx',
        columns: ['compliance_record_id', 'event_subtype'],
        when: (row) => ONE_SHOT_EVENTS.includes(String(row.event_subtype)),
      },
    ],
  },
  // The codes mailed for a forgotten password, and for the second step of signing in (which also holds the pending session).
  password_reset_otps: {
    columns: ['id', 'employee_id', 'otp_hash', 'expires_at', 'consumed_at', 'attempt_count', 'created_at'],
    defaults: () => ({ consumed_at: null, attempt_count: 0, created_at: now() }),
  },
  login_otps: {
    columns: ['id', 'employee_id', 'otp_hash', 'expires_at', 'consumed_at', 'attempt_count', 'access_token', 'token_expires_at', 'created_at'],
    defaults: () => ({ consumed_at: null, attempt_count: 0, created_at: now() }),
  },
  // A code belongs to a person on the staff list, or (employee_id empty) to an address that is not on it.
  signup_otps: {
    columns: ['id', 'employee_id', 'email', 'otp_hash', 'expires_at', 'consumed_at', 'attempt_count', 'created_at'],
    defaults: () => ({ employee_id: null, email: null, consumed_at: null, attempt_count: 0, created_at: now() }),
  },
  signup_requests: {
    columns: [
      'id',
      'email',
      'full_name',
      'department_id',
      'job_title',
      'birth_date',
      'date_hired',
      'phone',
      'employment_type',
      'status',
      'reviewed_by',
      'reviewed_at',
      'review_notes',
      'employee_id',
      'created_at',
    ],
    defaults: () => ({
      job_title: null,
      birth_date: null,
      date_hired: null,
      phone: null,
      status: 'PENDING',
      reviewed_by: null,
      reviewed_at: null,
      review_notes: null,
      employee_id: null,
      created_at: now(),
    }),
    unique: [{ name: 'signup_requests_one_waiting', columns: ['email'], when: (row) => row.status === 'PENDING' }],
  },
  notifications: {
    columns: [
      'id',
      'event_id',
      'employee_id',
      'channel',
      'recipient',
      'status',
      'provider_ref',
      'retry_count',
      'sent_at',
      'created_at',
      'read_at',
    ],
    defaults: () => ({
      status: 'QUEUED',
      provider_ref: null,
      retry_count: 0,
      sent_at: null,
      created_at: now(),
      read_at: null,
    }),
  },
  escalations: {
    columns: [
      'id',
      'event_id',
      'employee_id',
      'escalated_to_id',
      'status',
      'breach_duration_days',
      'acknowledged_at',
      'resolved_at',
      'created_at',
    ],
    defaults: () => ({
      status: 'OPEN',
      breach_duration_days: null,
      acknowledged_at: null,
      resolved_at: null,
      created_at: now(),
    }),
    unique: [{ name: 'escalations_event_id_key', columns: ['event_id'] }],
  },
  digital_signatures: {
    columns: ['id', 'admin_id', 'signature_path', 'is_active', 'created_at'],
    defaults: () => ({ is_active: true, created_at: now() }),
  },
  pep_logs: {
    columns: [
      'id',
      'employee_id',
      'exposure_date',
      'exposure_type',
      'prophylaxis_status',
      'follow_up_date',
      'notes',
    ],
    defaults: () => ({ follow_up_date: null, notes: null }),
  },
  pre_employment: {
    columns: [
      'id',
      'employee_id',
      'baseline_xray_path',
      'screening_result',
      'fit_for_duty',
      'cleared_at',
    ],
    defaults: () => ({
      baseline_xray_path: null,
      screening_result: null,
      fit_for_duty: false,
      cleared_at: null,
    }),
  },
  // `document_id` and its unique index come from migration 20261206000000_immunization_document_link.sql: one uploaded
  // certificate can produce at most one dose (a dose typed in directly has no document, and NULLs never collide).
  immunizations: {
    columns: [
      'id',
      'employee_id',
      'vaccine_type',
      'dose',
      'administered_date',
      'next_due_date',
      'quarter',
      'document_id',
    ],
    defaults: () => ({ next_due_date: null, quarter: null, document_id: null }),
    unique: [
      { name: 'immunizations_document_id_key', columns: ['document_id'] },
      // migration 20261210010000_immunization_dose_unique.sql: the same dose is recorded once. The vaccine is compared without
      // regard to capitals or spacing, as the registry and the import compare it.
      {
        name: 'immunizations_dose_once_key',
        columns: ['employee_id', 'vaccine_type', 'dose', 'administered_date'],
        normalise: { vaccine_type: (value) => String(value).replace(/\s+/g, ' ').trim().toLowerCase() },
      },
    ],
  },
};

type Relation =
  { kind: 'one'; column: string } | { kind: 'many'; childColumn: string };

/** Embeds written without a foreign-key name. A hinted embed (`table!<child>_<column>_fkey`) is resolved from its name. */
const RELATIONS: Record<string, Relation> = {
  'notifications>events': { kind: 'one', column: 'event_id' },
  'escalations>events': { kind: 'one', column: 'event_id' },
  'employees>compliance_records': { kind: 'many', childColumn: 'employee_id' },
};

interface SelectNode {
  columns: string[];
  embeds: EmbedNode[];
}
interface EmbedNode {
  alias: string;
  table: string;
  hint: string | null;
  inner: boolean;
  select: SelectNode;
}

function splitTopLevel(source: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of source) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

export function parseSelect(source: string): SelectNode {
  const node: SelectNode = { columns: [], embeds: [] };
  for (const raw of splitTopLevel(source)) {
    const item = raw.trim();
    if (!item) continue;
    const open = item.indexOf('(');
    if (open === -1) {
      node.columns.push(item);
      continue;
    }
    const [nameAndAlias, ...modifiers] = item
      .slice(0, open)
      .trim()
      .split('!')
      .map((part) => part.trim());
    const [alias, table] = nameAndAlias.includes(':')
      ? nameAndAlias.split(':').map((part) => part.trim())
      : [nameAndAlias, nameAndAlias];
    node.embeds.push({
      alias,
      table,
      hint: modifiers.find((m) => m !== 'inner') ?? null,
      inner: modifiers.includes('inner'),
      select: parseSelect(item.slice(open + 1, item.lastIndexOf(')'))),
    });
  }
  return node;
}

const unsupported = (what: string): never => {
  throw new Error(
    `in-memory Supabase: ${what} is not supported. Add it to src/test-utils/in-memory-supabase.ts (and its spec) before a test uses it.`,
  );
};

type Predicate = (row: Row) => boolean;

export class InMemoryDatabase {
  private readonly tables = new Map<string, Row[]>();
  private readonly objects = new Map<string, Buffer>();

  constructor() {
    for (const name of Object.keys(TABLES)) this.tables.set(name, []);
  }

  /** The supabase-js-shaped client the services get from `SupabaseService.getClient()`. */
  readonly client = {
    from: (table: string) => new Query(this, table),
    storage: {
      from: (bucket: string) => ({
        upload: (
          path: string,
          body: Buffer,
          options?: { upsert?: boolean },
        ) => {
          const key = `${bucket}/${path}`;
          if (this.objects.has(key) && !options?.upsert) {
            return Promise.resolve({
              data: null,
              error: { message: 'The resource already exists' },
            });
          }
          this.objects.set(key, body);
          return Promise.resolve({ data: { path }, error: null });
        },
        createSignedUrl: (path: string, expiresInSeconds: number) => {
          const key = `${bucket}/${path}`;
          if (!this.objects.has(key))
            return Promise.resolve({
              data: null,
              error: { message: 'Object not found' },
            });
          return Promise.resolve({
            data: {
              signedUrl: `https://storage.test/${key}?token=signed&expires=${expiresInSeconds}`,
            },
            error: null,
          });
        },
      }),
    },
  };

  /** Puts a row in without any checks, with the table's defaults and a generated id. For setting a test up. */
  seed(table: string, row: Row): Row {
    const stored = { ...this.spec(table).defaults?.(), ...row };
    if (stored.id === undefined) stored.id = randomUUID();
    this.rows(table).push(stored);
    return stored;
  }

  /** The stored rows of a table, for assertions. */
  all(table: string): Row[] {
    return this.rows(table).map((row) => ({ ...row }));
  }

  hasObject(bucket: string, path: string): boolean {
    return this.objects.has(`${bucket}/${path}`);
  }

  objectPaths(bucket: string): string[] {
    return [...this.objects.keys()]
      .filter((key) => key.startsWith(`${bucket}/`))
      .map((key) => key.slice(bucket.length + 1));
  }

  spec(table: string): TableSpec {
    const spec = TABLES[table];
    if (!spec) return unsupported(`the table "${table}"`);
    return spec;
  }

  rows(table: string): Row[] {
    this.spec(table);
    return this.tables.get(table)!;
  }
}

/** A column read from a row; `payload->>sourceId` reads a key of a JSON column. */
function readColumn(row: Row, column: string): unknown {
  const arrow = column.indexOf('->>');
  if (arrow === -1) return row[column];
  const json = row[column.slice(0, arrow)] as
    Record<string, unknown> | null | undefined;
  const value = json?.[column.slice(arrow + 3)];
  if (value === undefined) return null;
  return typeof value === 'string' ? value : JSON.stringify(value); // a number or boolean reads the same as String()
}

const baseColumn = (column: string) =>
  column.includes('->>') ? column.slice(0, column.indexOf('->>')) : column;

function dbError(code: string, message: string): DbError {
  return { code, message };
}

class Query implements PromiseLike<Result> {
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private selectSource = '*';
  private returning: string | null = null;
  private payload: Row | Row[] | null = null;
  private onConflict: string[] = [];
  private ignoreDuplicates = false;
  private readonly filters: { column: string; test: Predicate }[] = [];
  private readonly embedFilters = new Map<string, Predicate[]>();
  private readonly orders: { column: string; ascending: boolean }[] = [];
  private limitCount: number | null = null;
  private rangeWindow: { from: number; to: number } | null = null;
  private mode: 'many' | 'single' | 'maybe' = 'many';

  constructor(
    private readonly db: InMemoryDatabase,
    private readonly table: string,
  ) {
    db.spec(table);
  }

  select(columns = '*') {
    if (this.op === 'select') this.selectSource = columns;
    else this.returning = columns;
    return this;
  }
  insert(payload: Row | Row[]) {
    this.op = 'insert';
    this.payload = payload;
    return this;
  }
  upsert(
    payload: Row | Row[],
    options: { onConflict?: string; ignoreDuplicates?: boolean } = {},
  ) {
    this.op = 'upsert';
    this.payload = payload;
    this.onConflict = (options.onConflict ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    this.ignoreDuplicates = options.ignoreDuplicates ?? false;
    return this;
  }
  update(payload: Row) {
    this.op = 'update';
    this.payload = payload;
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }

  private where(column: string, test: (value: unknown) => boolean) {
    const dot = column.indexOf('.');
    if (dot !== -1 && !column.includes('->>')) {
      const relation = column.slice(0, dot);
      const inner = column.slice(dot + 1);
      const list = this.embedFilters.get(relation) ?? [];
      list.push((row) => test(readColumn(row, inner)));
      this.embedFilters.set(relation, list);
      return this;
    }
    this.filters.push({ column, test: (row) => test(readColumn(row, column)) });
    return this;
  }
  eq(column: string, value: unknown) {
    return this.where(column, (v) => v === value);
  }
  neq(column: string, value: unknown) {
    return this.where(column, (v) => v !== value);
  }
  in(column: string, values: unknown[]) {
    return this.where(column, (v) => values.includes(v));
  }
  is(column: string, value: null | boolean) {
    return this.where(column, (v) =>
      value === null ? v === null || v === undefined : v === value,
    );
  }
  gt(column: string, value: string | number) {
    return this.where(
      column,
      (v) => v !== null && v !== undefined && (v as string | number) > value,
    );
  }
  gte(column: string, value: string | number) {
    return this.where(
      column,
      (v) => v !== null && v !== undefined && (v as string | number) >= value,
    );
  }
  lt(column: string, value: string | number) {
    return this.where(
      column,
      (v) => v !== null && v !== undefined && (v as string | number) < value,
    );
  }
  lte(column: string, value: string | number) {
    return this.where(
      column,
      (v) => v !== null && v !== undefined && (v as string | number) <= value,
    );
  }
  not(column: string, operator: string, value: string | null) {
    // `.not('col', 'is', null)`: the column has a value.
    if (operator === 'is' && value === null)
      return this.where(column, (v) => v !== null && v !== undefined);
    if (operator !== 'in' || value === null)
      return unsupported(`.not(..., "${operator}", ...)`);
    const list = value
      .replace(/^\(|\)$/g, '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    return this.where(column, (v) => !list.includes(String(v)));
  }
  /** Only `column.eq.value` and `column.neq.value`, joined by commas: what the services write. */
  or(expression: string) {
    const clauses = expression.split(',').map((clause) => {
      const [column, operator, ...rest] = clause.split('.');
      const value = rest.join('.');
      if (operator !== 'eq' && operator !== 'neq')
        return unsupported(`.or("${clause}")`);
      return { column, operator, value };
    });
    this.filters.push({
      column: clauses.map((c) => c.column).join('|'),
      test: (row) =>
        clauses.some((c) =>
          c.operator === 'eq'
            ? String(readColumn(row, c.column)) === c.value
            : String(readColumn(row, c.column)) !== c.value,
        ),
    });
    return this;
  }
  order(column: string, options: { ascending?: boolean } = {}) {
    this.orders.push({ column, ascending: options.ascending ?? true });
    return this;
  }
  limit(count: number) {
    this.limitCount = count;
    return this;
  }
  returns() {
    return this;
  }
  /** The rows from position `from` to `to`, both counted from 0 and both included, as PostgREST pages them. */
  range(from: number, to: number) {
    this.rangeWindow = { from, to };
    return this;
  }
  /** Only a text with one `%` at its end ("starts with") or at its start ("ends with"), which is what the services write. */
  like(column: string, pattern: string) {
    const startsWith = pattern.endsWith('%') ? pattern.slice(0, -1) : null;
    const endsWith = pattern.startsWith('%') ? pattern.slice(1) : null;
    const text = startsWith ?? endsWith;
    if (text === null || text.includes('%') || text.includes('_'))
      return unsupported(`.like(..., "${pattern}")`);
    return this.where(column, (v) =>
      typeof v === 'string' && (startsWith !== null ? v.startsWith(text) : v.endsWith(text)),
    );
  }
  /** Only an exact match ignoring capitals (every `%` and `_` escaped), which is what the services write. */
  ilike(column: string, pattern: string) {
    if (/[%_]/.test(pattern.replace(/\\./g, ''))) return unsupported('.ilike()');
    const wanted = pattern.replace(/\\(.)/g, '$1').toLowerCase();
    return this.where(column, (v) => typeof v === 'string' && v.toLowerCase() === wanted);
  }
  single() {
    this.mode = 'single';
    return this.run();
  }
  maybeSingle() {
    this.mode = 'maybe';
    return this.run();
  }

  then<A = Result, B = never>(
    onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ) {
    return this.run().then(onfulfilled, onrejected);
  }

  private run(): Promise<Result> {
    return Promise.resolve().then(() => this.execute());
  }

  private checkColumns(table: string, columns: string[]): DbError | null {
    const known = this.db.spec(table).columns;
    const missing = columns
      .map(baseColumn)
      .find((column) => column !== '*' && !known.includes(column));
    return missing
      ? dbError('42703', `column ${table}.${missing} does not exist`)
      : null;
  }

  private matching(): Row[] {
    return this.db
      .rows(this.table)
      .filter((row) => this.filters.every((filter) => filter.test(row)));
  }

  private finish(rows: Row[]): Result {
    if (this.mode === 'many') return { data: rows, error: null };
    if (rows.length === 1) return { data: rows[0], error: null };
    if (rows.length === 0 && this.mode === 'maybe')
      return { data: null, error: null };
    return {
      data: null,
      error: dbError(
        'PGRST116',
        `JSON object requested, multiple (or no) rows returned (${rows.length} rows)`,
      ),
    };
  }

  private execute(): Result {
    const filterError = this.checkColumns(
      this.table,
      this.filters.flatMap((f) => f.column.split('|')),
    );
    if (filterError) return { data: null, error: filterError };
    switch (this.op) {
      case 'select':
        return this.executeSelect();
      case 'insert':
        return this.executeInsert();
      case 'upsert':
        return this.executeUpsert();
      case 'update':
        return this.executeUpdate();
      case 'delete':
        return this.executeDelete();
    }
  }

  private executeSelect(): Result {
    const node = parseSelect(this.selectSource);
    const columnError = this.checkColumns(this.table, node.columns);
    if (columnError) return { data: null, error: columnError };
    let rows = this.matching();
    for (const { column, ascending } of [...this.orders].reverse()) {
      const orderError = this.checkColumns(this.table, [column]);
      if (orderError) return { data: null, error: orderError };
      rows = [...rows].sort((a, b) => {
        const x = readColumn(a, column) as string | number;
        const y = readColumn(b, column) as string | number;
        if (x === y) return 0;
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return (x < y ? -1 : 1) * (ascending ? 1 : -1);
      });
    }
    const projected: Row[] = [];
    for (const row of rows) {
      const out = this.project(this.table, row, node, this.embedFilters);
      if (out) projected.push(out);
    }
    const windowed = this.rangeWindow
      ? projected.slice(this.rangeWindow.from, this.rangeWindow.to + 1)
      : projected;
    // The live database answers at most max_rows (supabase/config.toml) rows to one request, whatever was asked for, and says
    // nothing when it cuts. Copying that is what lets a test notice a list read that does not page (common/read-pages.ts).
    return this.finish(
      (this.limitCount === null ? windowed : windowed.slice(0, this.limitCount)).slice(0, MAX_ROWS_PER_REQUEST),
    );
  }

  /** One row shaped like the select asked for, or null when an `!inner` embed has no match (the row is dropped). */
  private project(
    table: string,
    row: Row,
    node: SelectNode,
    embedFilters: Map<string, Predicate[]>,
  ): Row | null {
    const out: Row = {};
    for (const column of node.columns) {
      if (column === '*') Object.assign(out, row);
      else out[baseColumn(column)] = row[baseColumn(column)];
    }
    for (const embed of node.embeds) {
      const filters =
        embedFilters.get(embed.alias) ?? embedFilters.get(embed.table) ?? [];
      const relation = this.relation(table, embed);
      if (relation.kind === 'one') {
        const target = this.db
          .rows(embed.table)
          .find((candidate) => candidate.id === row[relation.column]);
        const match =
          target && filters.every((test) => test(target)) ? target : null;
        if (!match) {
          if (embed.inner) return null;
          out[embed.alias] = null;
        } else {
          out[embed.alias] = this.project(
            embed.table,
            match,
            embed.select,
            new Map(),
          );
        }
      } else {
        const children = this.db
          .rows(embed.table)
          .filter(
            (child) =>
              child[relation.childColumn] === row.id &&
              filters.every((test) => test(child)),
          );
        if (embed.inner && children.length === 0) return null;
        out[embed.alias] = children
          .map((child) =>
            this.project(embed.table, child, embed.select, new Map()),
          )
          .filter((child): child is Row => child !== null);
      }
    }
    return out;
  }

  private relation(table: string, embed: EmbedNode): Relation {
    const fk = embed.hint
      ? new RegExp(`^${table}_(.+)_fkey$`).exec(embed.hint)
      : null;
    if (fk) return { kind: 'one', column: fk[1] };
    const known = RELATIONS[`${table}>${embed.table}`];
    if (known) return known;
    return unsupported(
      `an embed of "${embed.table}" inside "${table}" (add it to RELATIONS)`,
    );
  }

  /** Completes a row to what the database would store: defaults, an id, and the columns checked. */
  private complete(row: Row): { row: Row } | { error: DbError } {
    const error = this.checkColumns(this.table, Object.keys(row));
    if (error) return { error };
    const stored: Row = { ...this.db.spec(this.table).defaults?.(), ...row };
    if (stored.id === undefined) stored.id = randomUUID();
    return { row: stored };
  }

  private violation(row: Row, existing: Row[], ignore?: Row): DbError | null {
    for (const rule of this.db.spec(this.table).unique ?? []) {
      if (rule.when && !rule.when(row)) continue;
      if (
        rule.columns.some(
          (column) => row[column] === null || row[column] === undefined,
        )
      )
        continue; // NULLs never collide
      const clash = existing.find(
        (other) =>
          other !== ignore &&
          (!rule.when || rule.when(other)) &&
          rule.columns.every((column) => {
            const tidy = rule.normalise?.[column] ?? ((value: unknown) => value);
            return tidy(other[column]) === tidy(row[column]);
          }),
      );
      if (clash)
        return dbError(
          '23505',
          `duplicate key value violates unique constraint "${rule.name}"`,
        );
    }
    return null;
  }

  private shapeReturning(rows: Row[]): Result {
    if (this.returning === null) return { data: null, error: null };
    const node = parseSelect(this.returning);
    const columnError = this.checkColumns(this.table, node.columns);
    if (columnError) return { data: null, error: columnError };
    return this.finish(
      rows
        .map((row) => this.project(this.table, row, node, new Map()))
        .filter((row): row is Row => row !== null),
    );
  }

  private executeInsert(): Result {
    const incoming = Array.isArray(this.payload)
      ? this.payload
      : [this.payload as Row];
    const stored = this.db.rows(this.table);
    const added: Row[] = [];
    for (const raw of incoming) {
      const completed = this.complete(raw);
      if ('error' in completed) return { data: null, error: completed.error };
      const clash = this.violation(completed.row, [...stored, ...added]);
      if (clash) return { data: null, error: clash }; // nothing from this call is kept, as in one statement
      added.push(completed.row);
    }
    stored.push(...added);
    return this.shapeReturning(added);
  }

  private executeUpsert(): Result {
    const incoming = Array.isArray(this.payload)
      ? this.payload
      : [this.payload as Row];
    const stored = this.db.rows(this.table);
    const added: Row[] = [];
    const changes: { target: Row; values: Row }[] = [];
    const touched: Row[] = [];
    // Nothing is written until every row has passed: one statement, as in the real database.
    for (const raw of incoming) {
      const completed = this.complete(raw);
      if ('error' in completed) return { data: null, error: completed.error };
      const soFar = [...stored, ...added];
      const existing = soFar.find(
        (other) =>
          this.onConflict.length > 0 &&
          this.onConflict.every(
            (column) => other[column] === completed.row[column],
          ),
      );
      if (existing) {
        if (!this.ignoreDuplicates) {
          const clash = this.violation({ ...existing, ...raw }, soFar, existing);
          if (clash) return { data: null, error: clash };
          changes.push({ target: existing, values: raw });
          touched.push(existing);
        }
        continue;
      }
      const clash = this.violation(completed.row, soFar);
      if (clash) return { data: null, error: clash };
      added.push(completed.row);
      touched.push(completed.row);
    }
    for (const { target, values } of changes) Object.assign(target, values);
    stored.push(...added);
    return this.shapeReturning(touched);
  }

  private executeUpdate(): Result {
    const values = this.payload as Row;
    const error = this.checkColumns(this.table, Object.keys(values));
    if (error) return { data: null, error };
    const rows = this.matching();
    for (const row of rows) {
      const clash = this.violation(
        { ...row, ...values },
        this.db.rows(this.table),
        row,
      );
      if (clash) return { data: null, error: clash };
    }
    for (const row of rows) Object.assign(row, values);
    return this.shapeReturning(rows);
  }

  private executeDelete(): Result {
    const rows = this.matching();
    const stored = this.db.rows(this.table);
    for (const row of rows) stored.splice(stored.indexOf(row), 1);
    return this.shapeReturning(rows);
  }
}
