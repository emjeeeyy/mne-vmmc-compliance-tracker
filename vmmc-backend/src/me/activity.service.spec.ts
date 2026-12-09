import { EmployeeContext } from '../auth/types/role';
import { SupabaseService } from '../supabase/supabase.service';
import { createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import {
  ActivityService,
  AuditLogRow,
  EXPORT_CHUNK_SIZE,
  MAX_EXPORT_ROWS,
  PERSONAL_ENTITY_TYPES,
  categoryOf,
  describe as describeAuditAction,
  describePersonal,
} from './activity.service';

describe('describe', () => {
  it('uses friendly labels for request failures and authentication actions', () => {
    expect(describeAuditAction('FAILED_UPDATE', 'documents')).toBe('Failed to Update Laboratory Documents');
    expect(describeAuditAction('LOGOUT', 'auth')).toBe('Signed Out');
    expect(describeAuditAction('PASSWORD_CHANGED', 'auth')).toBe('Password Changed');
  });

  it('says a file check only checked, and an import imported, rather than "Created ... Entry" for both', () => {
    expect(describeAuditAction('CREATE', 'imports-check')).toBe('Checked a Health Record Import File');
    expect(describeAuditAction('CREATE', 'imports-commit')).toBe('Imported Health Records from a File');
    expect(describeAuditAction('FAILED_CREATE', 'imports-commit')).toBe('Failed to Create Health Record Import Entry');
    expect(describeAuditAction('ACCESS_DENIED', 'imports-check')).toBe('Blocked Access Attempt: Import File Check');
  });

  it('does not call a staff list import a health record import', () => {
    expect(describeAuditAction('CREATE', 'imports-check-staff')).toBe('Checked a Staff List File');
    expect(describeAuditAction('CREATE', 'imports-commit-staff')).toBe('Imported a Staff List from a File');
    expect(describeAuditAction('FAILED_CREATE', 'imports-commit-staff')).toBe('Failed to Create Staff List Import Entry');
  });

  it('says what was done with a sign-up request, and words the steps of signing up', () => {
    expect(describeAuditAction('ACCESS', 'signup-requests')).toBe('Accessed Sign-up Requests');
    expect(describeAuditAction('UPDATE', 'signup-requests-approve')).toBe('Accepted a Sign-up Request');
    expect(describeAuditAction('UPDATE', 'signup-requests-reject')).toBe('Rejected a Sign-up Request');
    expect(describeAuditAction('FAILED_UPDATE', 'signup-requests-approve')).toBe('Failed to Update Sign-up Request');
    expect(describeAuditAction('SIGNUP_REQUESTED', 'auth')).toBe('Sign-up Code Requested');
    expect(describeAuditAction('SIGNUP_CODE_FAILED', 'auth')).toBe('Failed Sign-up Code Attempt');
    expect(describeAuditAction('SIGNUP_ACCESS_REQUESTED', 'auth')).toBe('Someone Asked to Be Added');
  });

  it('names the closing of a critical case, and the page the request goes through', () => {
    expect(describeAuditAction('CRITICAL_CASE_CLOSED', 'compliance-record')).toBe('Closed a Critical Case');
    expect(describeAuditAction('CREATE', 'clinical-cases')).toBe('Created Critical Case Entry');
  });
});

describe('describePersonal', () => {
  it('says each sign-in event as a plain sentence', () => {
    expect(describePersonal('LOGIN', 'auth')).toBe('You signed in');
    expect(describePersonal('LOGIN_FAILED', 'auth')).toBe('A sign-in to your account failed');
    expect(describePersonal('LOGOUT', 'auth')).toBe('You signed out');
    expect(describePersonal('PASSWORD_CHANGED', 'auth')).toBe('You changed your password');
    expect(describePersonal('PASSWORD_CHANGE_FAILED', 'auth')).toBe('A password change did not go through');
    expect(describePersonal('PASSWORD_RESET_REQUESTED', 'auth')).toBe('You asked to reset your password');
    expect(describePersonal('PASSWORD_RESET_OTP_FAILED', 'auth')).toBe('A wrong password reset code was entered');
    expect(describePersonal('PASSWORD_RESET', 'auth')).toBe('You reset your password');
    expect(describePersonal('ACCOUNT_CREATED', 'auth')).toBe('Your account was created');
  });

  it('says what was done with a document, and what was blocked or failed', () => {
    expect(describePersonal('ACCESS', 'documents')).toBe('You opened a document file');
    expect(describePersonal('CREATE', 'documents')).toBe('You uploaded a document');
    expect(describePersonal('UPDATE', 'documents')).toBe('You reviewed a document');
    expect(describePersonal('ACCESS', 'me-documents')).toBe('You opened your document history');
    expect(describePersonal('FAILED_CREATE', 'documents')).toBe('A document upload did not go through');
    expect(describePersonal('ACCESS_DENIED', 'documents')).toBe('You were blocked from a document');
    expect(describePersonal('FAILED_ACCESS', 'documents')).toBe('A document could not be opened');
  });

  it('says what was done with notifications', () => {
    expect(describePersonal('ACCESS', 'me-notifications')).toBe('You opened your notifications');
    expect(describePersonal('UPDATE', 'me-notifications')).toBe('You marked your notifications as read');
    expect(describePersonal('FAILED_ACCESS', 'me-notifications')).toBe('Your notifications could not be opened');
  });

  it('never shows the raw code or an upper-case verb, even for a combination it has no sentence for', () => {
    const odd = describePersonal('SOMETHING_NEW', 'auth');
    expect(odd).toBe('Account activity');
    expect(describePersonal('DELETE', 'documents')).toBe('Document activity');
    expect(describePersonal('CREATE', 'me-notifications')).toBe('Notification activity');
    expect(describePersonal('ACCESS', null)).toBe('Account activity');
  });
});

describe('categoryOf', () => {
  it('uses the three kinds the paper names, and no other word', () => {
    expect(categoryOf('auth')).toBe('Logins');
    expect(categoryOf('documents')).toBe('Document Access');
    expect(categoryOf('me-documents')).toBe('Document Access');
    expect(categoryOf('me-notifications')).toBe('Notifications');
  });

  it('is only ever asked about the entity types the log lets through', () => {
    for (const type of PERSONAL_ENTITY_TYPES) {
      expect(['Logins', 'Document Access', 'Notifications']).toContain(categoryOf(type));
    }
  });

  it('has a safe answer for anything else', () => {
    expect(categoryOf('dashboard')).toBe('Account');
    expect(categoryOf(null)).toBe('Account');
  });
});

const EMPLOYEE = { id: 'employee-1', role: 'STAFF' } as EmployeeContext;

function row(overrides: Partial<AuditLogRow> = {}): AuditLogRow {
  return {
    id: 'audit-1',
    action: 'ACCESS',
    entity_type: 'documents',
    entity_id: '904a7c1e-0000-4000-8000-000000000904',
    ip_address: '10.0.0.5',
    user_agent: null,
    timestamp: '2026-08-20T09:15:00Z',
    ...overrides,
  };
}

describe('ActivityService.listActivityLogs', () => {
  function serviceReturning(rows: AuditLogRow[]) {
    const { client } = createSupabaseClientMock([{ data: rows, error: null }]);
    const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
    return { service: new ActivityService(supabaseService), client };
  }

  it('returns the rows of a page, same-time events included, each in plain words with its kind', async () => {
    const { service } = serviceReturning([
      row({ id: '3', entity_type: 'me-notifications' }),
      row({ id: '2', entity_type: 'documents', timestamp: '2026-08-20T09:14:59Z' }),
      row({ id: '1', entity_type: 'documents', timestamp: '2026-08-20T09:14:59Z' }),
    ]);

    const page = await service.listActivityLogs(EMPLOYEE, 2);

    expect(page.items.map((entry) => entry.action)).toEqual(['ACCESS', 'ACCESS']);
    expect(page.items[0]).toMatchObject({
      title: 'You opened your notifications',
      category: 'Notifications',
      entityType: 'me-notifications',
      entityRef: '904A7C',
    });
    expect(page.items[1]).toMatchObject({ title: 'You opened a document file', category: 'Document Access' });
    expect(page.nextCursor).toEqual({ timestamp: '2026-08-20T09:14:59Z', id: '2' });
  });

  it('asks the database for only the paper\'s three kinds, so background reads are never fetched, counted or paged through', async () => {
    const { service, client } = serviceReturning([row()]);

    await service.listActivityLogs(EMPLOYEE, 30);

    const chain = (client.from as jest.Mock).mock.results[0].value as { in: jest.Mock; eq: jest.Mock };
    expect(chain.in).toHaveBeenCalledWith('entity_type', [...PERSONAL_ENTITY_TYPES]);
    expect(chain.eq).toHaveBeenCalledWith('actor_id', EMPLOYEE.id);
  });

  it('lets through sign-ins, documents and notifications only', () => {
    expect([...PERSONAL_ENTITY_TYPES].sort()).toEqual(['auth', 'documents', 'me-documents', 'me-notifications']);
  });

  it('requests a stable, caller-scoped cursor page with one extra row to determine the next cursor', async () => {
    const { service, client } = serviceReturning([row()]);

    await service.listActivityLogs(EMPLOYEE, 30, '2026-08-20T09:15:00Z', '904a7c1e-0000-4000-8000-000000000904');

    const chain = (client.from as jest.Mock).mock.results[0].value as {
      eq: jest.Mock;
      order: jest.Mock;
      or: jest.Mock;
      limit: jest.Mock;
    };
    expect(chain.eq).toHaveBeenCalledWith('actor_id', EMPLOYEE.id);
    expect(chain.or).toHaveBeenCalledWith('timestamp.lt.2026-08-20T09:15:00Z,and(timestamp.eq.2026-08-20T09:15:00Z,id.lt.904a7c1e-0000-4000-8000-000000000904)');
    expect(chain.order).toHaveBeenNthCalledWith(1, 'timestamp', { ascending: false });
    expect(chain.order).toHaveBeenNthCalledWith(2, 'id', { ascending: false });
    expect(chain.limit).toHaveBeenCalledWith(31);
  });

  it('leaves entityRef null when the audit row has no entity id', async () => {
    const { service } = serviceReturning([row({ action: 'LOGIN', entity_type: null, entity_id: null })]);
    const page = await service.listActivityLogs(EMPLOYEE);

    expect(page.items[0].action).toBe('LOGIN');
    expect(page.items[0].entityRef).toBeNull();
  });
});

describe('ActivityService.exportActivityLogs', () => {
  function rows(count: number, from = 0): AuditLogRow[] {
    return Array.from({ length: count }, (_, i) =>
      row({ id: `id-${from + i}`, entity_type: 'me-notifications', timestamp: `2026-08-20T09:${String(59 - ((from + i) % 60)).padStart(2, '0')}:00Z` }),
    );
  }

  function serviceWith(...results: AuditLogRow[][]) {
    const { client, calls } = createSupabaseClientMock(results.map((data) => ({ data, error: null })));
    const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
    return { service: new ActivityService(supabaseService), client, calls };
  }

  it('answers a short log in one database read, with nothing left out', async () => {
    const { service, calls } = serviceWith(rows(3));

    const result = await service.exportActivityLogs(EMPLOYEE);

    expect(calls).toHaveLength(1);
    expect(result.items).toHaveLength(3);
    expect(result.truncated).toBe(false);
    expect(result.items[0]).toMatchObject({ title: 'You opened your notifications', category: 'Notifications' });
  });

  it('reads a long log in big chunks on the server, one after another from where the last stopped', async () => {
    // A chunk asks for one extra row to learn there is more; the extra row is not returned and starts the next chunk.
    const { service, client, calls } = serviceWith(rows(EXPORT_CHUNK_SIZE + 1), rows(40, EXPORT_CHUNK_SIZE));

    const result = await service.exportActivityLogs(EMPLOYEE);

    expect(calls).toHaveLength(2);
    expect(result.items).toHaveLength(EXPORT_CHUNK_SIZE + 40);
    expect(result.truncated).toBe(false);
    const first = (client.from as jest.Mock).mock.results[0].value as { limit: jest.Mock; or: jest.Mock };
    const second = (client.from as jest.Mock).mock.results[1].value as { limit: jest.Mock; or: jest.Mock };
    expect(first.limit).toHaveBeenCalledWith(EXPORT_CHUNK_SIZE + 1);
    expect(first.or).not.toHaveBeenCalled();
    expect(second.or).toHaveBeenCalledTimes(1);
    // The cursor is the last row KEPT from the first chunk, not the extra one.
    expect(second.or.mock.calls[0][0]).toContain(`id.lt.id-${EXPORT_CHUNK_SIZE - 1}`);
  });

  it('keeps every chunk under the 1,000 rows the database answers with at most, or the log would end early without saying so', () => {
    expect(EXPORT_CHUNK_SIZE + 1).toBeLessThanOrEqual(1000);
  });

  it('asks for the same three kinds as the screen, so the file holds what the screen shows', async () => {
    const { service, client } = serviceWith(rows(1));

    await service.exportActivityLogs(EMPLOYEE);

    const chain = (client.from as jest.Mock).mock.results[0].value as { in: jest.Mock; eq: jest.Mock };
    expect(chain.in).toHaveBeenCalledWith('entity_type', [...PERSONAL_ENTITY_TYPES]);
    expect(chain.eq).toHaveBeenCalledWith('actor_id', EMPLOYEE.id);
  });

  it('stops at the cap and says so, instead of reading without end', async () => {
    const { service, calls } = serviceWith(rows(EXPORT_CHUNK_SIZE + 1), rows(EXPORT_CHUNK_SIZE + 1, EXPORT_CHUNK_SIZE));

    const result = await service.exportActivityLogs(EMPLOYEE, EXPORT_CHUNK_SIZE + 100);

    expect(calls).toHaveLength(2);
    expect(result.items).toHaveLength(EXPORT_CHUNK_SIZE + 100);
    expect(result.truncated).toBe(true);
  });

  it('does not call it cut short when the log ends exactly at the cap', async () => {
    const { service } = serviceWith(rows(EXPORT_CHUNK_SIZE));

    const result = await service.exportActivityLogs(EMPLOYEE, EXPORT_CHUNK_SIZE);

    expect(result.items).toHaveLength(EXPORT_CHUNK_SIZE);
    expect(result.truncated).toBe(false);
  });

  it('has a cap well above a busy person\'s log (about 5,000 rows were seen) but not unlimited', () => {
    expect(MAX_EXPORT_ROWS).toBeGreaterThanOrEqual(10000);
    expect(MAX_EXPORT_ROWS).toBeLessThanOrEqual(50000);
  });

  it('passes a database error up instead of returning a half-empty file', async () => {
    const { client } = createSupabaseClientMock([{ data: null, error: { message: 'boom' } }]);
    const service = new ActivityService({ getClient: jest.fn(() => client) } as unknown as SupabaseService);

    await expect(service.exportActivityLogs(EMPLOYEE)).rejects.toEqual({ message: 'boom' });
  });
});
