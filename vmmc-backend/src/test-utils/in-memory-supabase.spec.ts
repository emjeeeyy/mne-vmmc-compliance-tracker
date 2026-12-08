import { InMemoryDatabase, parseSelect } from './in-memory-supabase';

/** The in-memory database is what the golden-path test stands on, so its own behaviour is pinned here. */
function setup() {
  const db = new InMemoryDatabase();
  const from = (table: string) =>
    db.client.from(table) as unknown as Record<
      string,
      (...args: unknown[]) => any
    >;
  return { db, from };
}

describe('InMemoryDatabase - rows, defaults and columns', () => {
  it('stores an insert with the table defaults and an id, and returns only the columns asked for', async () => {
    const { db } = setup();

    const { data, error } = await db.client
      .from('compliance_records')
      .insert({ employee_id: 'e1', cycle_year: 2026 })
      .select('id, status')
      .single();

    expect(error).toBeNull();
    expect(Object.keys(data as object).sort()).toEqual(['id', 'status']);
    expect((data as { status: string }).status).toBe('PENDING');
    expect(db.all('compliance_records')).toHaveLength(1);
  });

  it('refuses a column the table does not have, like the real database (42703), in a select, an insert and a filter', async () => {
    const { db } = setup();
    db.seed('departments', { id: 'd1', name: 'Pulmonary', code: 'PUL' });

    expect(
      (await db.client.from('departments').select('id, nope')).error?.code,
    ).toBe('42703');
    expect(
      (await db.client.from('departments').insert({ nope: 1 })).error?.code,
    ).toBe('42703');
    expect(
      (await db.client.from('departments').select('id').eq('nope', 1)).error
        ?.code,
    ).toBe('42703');
  });

  it('single() wants exactly one row; maybeSingle() allows none', async () => {
    const { db } = setup();
    db.seed('departments', { id: 'd1', name: 'A', code: 'A' });
    db.seed('departments', { id: 'd2', name: 'B', code: 'B' });

    expect(
      (
        await db.client
          .from('departments')
          .select('id')
          .eq('code', 'A')
          .single()
      ).data,
    ).toEqual({ id: 'd1' });
    expect(
      (
        await db.client
          .from('departments')
          .select('id')
          .eq('code', 'Z')
          .maybeSingle()
      ).data,
    ).toBeNull();
    expect(
      (
        await db.client
          .from('departments')
          .select('id')
          .eq('code', 'Z')
          .single()
      ).error?.code,
    ).toBe('PGRST116');
    expect(
      (await db.client.from('departments').select('id').maybeSingle()).error
        ?.code,
    ).toBe('PGRST116'); // two rows
  });
});

describe('InMemoryDatabase - unique rules', () => {
  it('answers 23505 on a duplicate, keeps nothing from that statement, and lets NULLs repeat', async () => {
    const { db } = setup();
    expect(
      (
        await db.client
          .from('documents')
          .insert({ employee_id: 'e1', idempotency_key: 'k1' })
      ).error,
    ).toBeNull();

    const clash = await db.client.from('documents').insert([
      { employee_id: 'e1', idempotency_key: 'k2' },
      { employee_id: 'e1', idempotency_key: 'k1' },
    ]);
    expect(clash.error?.code).toBe('23505');
    expect(db.all('documents')).toHaveLength(1); // the k2 row of the failed statement was not kept

    expect(
      (await db.client.from('documents').insert({ employee_id: 'e1' })).error,
    ).toBeNull();
    expect(
      (await db.client.from('documents').insert({ employee_id: 'e1' })).error,
    ).toBeNull(); // two NULL keys are fine
  });

  it('lets a record have each one-shot event once, but repeating events any number of times', async () => {
    const { db } = setup();
    const event = (subtype: string) => ({
      employee_id: 'e1',
      compliance_record_id: 'r1',
      event_type: 'WARNING',
      event_subtype: subtype,
      message: 'm',
    });

    expect(
      (await db.client.from('events').insert(event('FIRST_REMINDER'))).error,
    ).toBeNull();
    expect(
      (await db.client.from('events').insert(event('FIRST_REMINDER'))).error
        ?.code,
    ).toBe('23505');
    expect(
      (await db.client.from('events').insert(event('WEEKLY_REMINDER'))).error,
    ).toBeNull();
    expect(
      (await db.client.from('events').insert(event('WEEKLY_REMINDER'))).error,
    ).toBeNull();
  });

  it('upsert is one statement: when any row clashes, no row is added and none is changed', async () => {
    const { db } = setup();
    const person = (employeeId: string, email: string, name = 'Someone') => ({ employee_id: employeeId, email, full_name: name });
    await db.client.from('employees').insert([person('T-1', 'a@x.test', 'Ana'), person('T-2', 'b@x.test', 'Ben')]);
    const before = db.all('employees');

    const { error } = await db.client
      .from('employees')
      .upsert([person('T-1', 'a@x.test', 'Ana Renamed'), person('T-3', 'c@x.test'), person('T-4', 'b@x.test')], { onConflict: 'employee_id' });

    expect(error?.code).toBe('23505'); // two employees cannot share an email
    expect(db.all('employees')).toEqual(before);

    await db.client.from('employees').upsert([person('T-1', 'new@x.test', 'Ana')], { onConflict: 'employee_id' });
    expect(db.all('employees').map((r) => r.email)).toEqual(['new@x.test', 'b@x.test']);
  });

  it('upsert with ignoreDuplicates adds only what is new and leaves an existing row exactly as it is', async () => {
    const { db } = setup();
    const row = (employee: string, status?: string) => ({
      employee_id: employee,
      sla_definition_id: 's1',
      cycle_year: 2026,
      ...(status ? { status } : {}),
    });
    await db.client.from('compliance_records').insert(row('e1', 'COMPLIANT'));

    const { error } = await db.client
      .from('compliance_records')
      .upsert([row('e1'), row('e2')], {
        onConflict: 'employee_id,sla_definition_id,cycle_year',
        ignoreDuplicates: true,
      });

    expect(error).toBeNull();
    const rows = db.all('compliance_records');
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.employee_id === 'e1')?.status).toBe('COMPLIANT');
  });
});

describe('InMemoryDatabase - filters, order, update', () => {
  it('supports eq, neq, in, is null, gte, not-in, or and a JSON key, with order and limit', async () => {
    const { db } = setup();
    db.seed('events', {
      employee_id: 'e1',
      event_type: 'WARNING',
      event_subtype: 'A',
      message: 'm',
      severity: 1,
      payload: { sourceId: 'doc-1' },
      detected_at: '2026-06-01T00:00:00Z',
    });
    db.seed('events', {
      employee_id: 'e2',
      event_type: 'WARNING',
      event_subtype: 'B',
      message: 'm',
      severity: 2,
      payload: null,
      detected_at: '2026-06-02T00:00:00Z',
    });
    db.seed('events', {
      employee_id: 'e3',
      event_type: 'EXCEPTION',
      event_subtype: 'C',
      message: 'm',
      severity: 3,
      payload: null,
      detected_at: '2026-06-03T00:00:00Z',
    });
    const ids = async (query: PromiseLike<{ data: unknown }>) =>
      ((await query).data as { event_subtype: string }[]).map(
        (r) => r.event_subtype,
      );
    const events = () => db.client.from('events').select('event_subtype');

    expect(await ids(events().eq('event_type', 'WARNING'))).toEqual(['A', 'B']);
    expect(await ids(events().neq('event_type', 'WARNING'))).toEqual(['C']);
    expect(await ids(events().in('employee_id', ['e1', 'e3']))).toEqual([
      'A',
      'C',
    ]);
    expect(await ids(events().is('compliance_record_id', null))).toEqual([
      'A',
      'B',
      'C',
    ]);
    expect(await ids(events().gte('severity', 2))).toEqual(['B', 'C']);
    expect(await ids(events().not('employee_id', 'in', '(e1,e2)'))).toEqual([
      'C',
    ]);
    expect(await ids(events().not('payload', 'is', null))).toEqual(['A']);
    expect(
      await ids(events().or('event_type.eq.EXCEPTION,employee_id.eq.e1')),
    ).toEqual(['A', 'C']);
    expect(await ids(events().eq('payload->>sourceId', 'doc-1'))).toEqual([
      'A',
    ]);
    expect(
      await ids(events().order('detected_at', { ascending: false }).limit(2)),
    ).toEqual(['C', 'B']);
  });

  it('update changes only the matching rows and can hand them back', async () => {
    const { db } = setup();
    db.seed('compliance_records', {
      id: 'r1',
      employee_id: 'e1',
      cycle_year: 2026,
    });
    db.seed('compliance_records', {
      id: 'r2',
      employee_id: 'e2',
      cycle_year: 2026,
    });

    const { data } = await db.client
      .from('compliance_records')
      .update({ status: 'COMPLIANT' })
      .eq('id', 'r2')
      .select('id, status')
      .single();

    expect(data).toEqual({ id: 'r2', status: 'COMPLIANT' });
    expect(db.all('compliance_records').map((r) => r.status)).toEqual([
      'PENDING',
      'COMPLIANT',
    ]);
  });
});

describe('InMemoryDatabase - embedded selects', () => {
  function world() {
    const { db } = setup();
    db.seed('departments', { id: 'd1', name: 'Pulmonary', code: 'PUL' });
    db.seed('employees', {
      id: 'e1',
      employee_id: 'VMMC-1',
      full_name: 'Ana',
      department_id: 'd1',
      email: 'a@x',
      birth_date: '1990-06-20',
    });
    db.seed('employees', {
      id: 'e2',
      employee_id: 'VMMC-2',
      full_name: 'Ben',
      department_id: 'd1',
      email: 'b@x',
      birth_date: '1990-07-20',
    });
    db.seed('compliance_records', {
      id: 'r1',
      employee_id: 'e1',
      cycle_year: 2026,
    });
    db.seed('compliance_records', {
      id: 'r0',
      employee_id: 'e1',
      cycle_year: 2025,
    });
    return db;
  }

  it('resolves a many-to-one embed from its foreign-key name, including a nested one', async () => {
    const db = world();
    db.seed('documents', {
      id: 'doc1',
      employee_id: 'e1',
      compliance_record_id: 'r1',
      storage_path: 'p',
      file_type: 'application/pdf',
      file_size_bytes: 1,
      doc_type: 'APE',
    });

    const { data } = await db.client
      .from('documents')
      .select(
        'id, compliance_records!documents_compliance_record_id_fkey ( status ), employees!documents_employee_id_fkey ( full_name, departments!employees_department_id_fkey ( name ) )',
      )
      .single();

    expect(data).toEqual({
      id: 'doc1',
      compliance_records: { status: 'PENDING' },
      employees: { full_name: 'Ana', departments: { name: 'Pulmonary' } },
    });
  });

  it('a one-to-many embed with !inner and a filter on the embedded table drops people with no matching row', async () => {
    const db = world();

    const { data } = await db.client
      .from('employees')
      .select('employee_id, compliance_records!inner ( cycle_year )')
      .eq('compliance_records.cycle_year', 2026)
      .order('employee_id');

    expect(data).toEqual([
      { employee_id: 'VMMC-1', compliance_records: [{ cycle_year: 2026 }] },
    ]); // Ben has no 2026 record
  });

  it('a notifications row embeds its event without a foreign-key name', async () => {
    const { db } = setup();
    db.seed('events', {
      id: 'ev1',
      employee_id: 'e1',
      event_type: 'INFORMATIONAL',
      event_subtype: 'CLEARANCE_RECORDED',
      message: 'ok',
    });
    db.seed('notifications', {
      id: 'n1',
      event_id: 'ev1',
      employee_id: 'e1',
      channel: 'IN_APP',
      recipient: 'x',
    });

    const { data } = await db.client
      .from('notifications')
      .select('id, events!inner ( message )')
      .eq('employee_id', 'e1');

    expect(data).toEqual([{ id: 'n1', events: { message: 'ok' } }]);
  });
});

describe('InMemoryDatabase - matching an address however it is capitalised', () => {
  it('matches the whole value, ignoring capitals, with an escaped _ taken as itself', async () => {
    const { db, from } = setup();
    db.seed('employees', { id: 'e1', email: 'Ana_Cruz@Example.test' });
    db.seed('employees', { id: 'e2', email: 'anaXcruz@example.test' });

    const { data } = await from('employees').select('id').ilike('email', 'ana\\_cruz@example.test');

    expect(data).toEqual([{ id: 'e1' }]);
  });

  it('keeps one waiting sign-up request per address, and allows another once the first was decided', async () => {
    const { from } = setup();
    const ask = () => from('signup_requests').insert({ email: 'a@x', full_name: 'Ana', department_id: 'd1', employment_type: 'COS' });

    expect((await ask()).error).toBeNull();
    expect((await ask()).error?.code).toBe('23505');
    await from('signup_requests').update({ status: 'REJECTED' }).eq('email', 'a@x');
    expect((await ask()).error).toBeNull();
  });
});

describe('InMemoryDatabase - what it refuses, and storage', () => {
  it('throws, rather than guessing, for a table, a method or an embed it was not taught', () => {
    const { db, from } = setup();

    expect(() => db.client.from('audit_logs')).toThrow(
      /table "audit_logs" is not supported/,
    );
    expect(() => {
      from('employees').ilike('full_name', '%a%');
    }).toThrow(/ilike\(\) is not supported/);
    expect(() => {
      from('employees').or('role.in.(A,B)');
    }).toThrow(/is not supported/);
    db.seed('employees', {
      id: 'e1',
      employee_id: 'VMMC-1',
      full_name: 'Ana',
      department_id: 'd1',
      email: 'a@x',
      birth_date: '1990-06-20',
    });
    return expect(
      db.client.from('employees').select('id, departments ( name )'),
    ).rejects.toThrow(/embed of "departments" inside "employees"/);
  });

  it('keeps uploaded files, refuses to overwrite one, and signs a link only for a file that exists', async () => {
    const { db } = setup();
    const bucket = db.client.storage.from('documents');

    expect(
      (await bucket.upload('e1/a.pdf', Buffer.from('%PDF'), { upsert: false }))
        .error,
    ).toBeNull();
    expect(
      (await bucket.upload('e1/a.pdf', Buffer.from('%PDF'), { upsert: false }))
        .error,
    ).not.toBeNull();
    expect(db.objectPaths('documents')).toEqual(['e1/a.pdf']);
    expect(
      (await bucket.createSignedUrl('e1/a.pdf', 60)).data?.signedUrl,
    ).toContain('documents/e1/a.pdf');
    expect(
      (await bucket.createSignedUrl('e1/missing.pdf', 60)).error,
    ).not.toBeNull();
  });
});

describe('parseSelect', () => {
  it('reads columns and nested embeds, with an alias, a foreign-key hint and !inner', () => {
    const node =
      parseSelect(`id, reviewer:employees!documents_reviewed_by_fkey ( full_name ),
      compliance_records!inner ( cycle_year, x ( y ) )`);

    expect(node.columns).toEqual(['id']);
    expect(node.embeds.map((e) => [e.alias, e.table, e.hint, e.inner])).toEqual(
      [
        ['reviewer', 'employees', 'documents_reviewed_by_fkey', false],
        ['compliance_records', 'compliance_records', null, true],
      ],
    );
    expect(node.embeds[1].select.embeds[0].table).toBe('x');
  });
});
