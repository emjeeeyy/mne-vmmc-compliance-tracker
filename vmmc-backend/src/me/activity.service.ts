import { BadRequestException, Injectable } from '@nestjs/common';
import { EmployeeContext } from '../auth/types/role';
import { describeUserAgent } from '../common/describe-user-agent';
import { SupabaseService } from '../supabase/supabase.service';

export interface AuditLogRow {
  id: string;
  action: string;
  entity_type: string | null;
  entity_id?: string | null;
  ip_address: string | null;
  user_agent: string | null;
  timestamp: string;
}

export const DEFAULT_ACTIVITY_LIMIT = 30;
export const MAX_ACTIVITY_LIMIT = 50;

/**
 * The download reads the log on the server in chunks of this many rows. A chunk asks the database for one more row than it
 * keeps (to learn whether there is more), and the database answers with at most 1,000 rows, so a chunk of 1,000 would lose
 * its extra row and end the file early without a word. 500 stays well under that.
 */
export const EXPORT_CHUNK_SIZE = 500;
/** About 5,000 rows were seen on a busy test account. This is a safety stop, not a limit anyone should meet. */
export const MAX_EXPORT_ROWS = 20000;

/**
 * The paper (Chapter 3) describes the person's own log as "Logins, Document Access, Notifications". These are the entity names the
 * request auditor files those under. Everything else the auditor records (the dashboard loading, the profile reading its own
 * devices, the screen asking for its own history...) is a screen asking for data, not something the person did, so it is
 * left out here. The database does the filtering, so a page is full of real entries and "Load more" never pages through noise.
 * The administrator's system-wide trail (`/audit-trail`) is separate and still shows everything.
 */
export const PERSONAL_ENTITY_TYPES = ['auth', 'documents', 'me-documents', 'me-notifications'] as const;

export interface ActivityLogCursor {
  timestamp: string;
  id: string;
}

export interface ActivityLogItem {
  /** A plain sentence ("You signed in"), not the audit code. */
  title: string;
  /** One of the paper's three kinds: Logins, Document Access, Notifications. */
  category: string;
  time: string;
  ip: string | null;
  action: string;
  entityType: string | null;
  entityRef: string | null;
}

export interface ActivityLogPage {
  items: ActivityLogItem[];
  nextCursor: ActivityLogCursor | null;
}

export interface ActivityLogExport {
  items: ActivityLogItem[];
  /** True only if the log was longer than the safety cap, so the file holds the newest entries and not all of them. */
  truncated: boolean;
}

const ENTITY_LABELS: Record<string, string> = {
  auth: 'Account',
  departments: 'Departments',
  compliance: 'Health Registry Tracker',
  dashboard: 'Home Dashboard',
  documents: 'Laboratory Documents',
  'review-queue': 'Review Queue',
  escalations: 'Escalations',
  reports: 'Compliance Reports',
  registry: 'Modules Registry',
  'audit-trail': 'System Audit Trail',
  notifications: 'Notification Log',
  'pep-logs': 'PEP Exposure Log',
  immunizations: 'Immunization Record',
  'pre-employment': 'Pre-Employment Screening',
  imports: 'Health Record Import',
  'imports-check': 'Import File Check',
  'imports-commit': 'Health Record Import',
  'imports-check-staff': 'Staff List Check',
  'imports-commit-staff': 'Staff List Import',
  'change-requests': 'Change Request',
  'signup-requests': 'Sign-up Requests',
  'signup-requests-approve': 'Sign-up Request',
  'signup-requests-reject': 'Sign-up Request',
  monitoring: 'Compliance Scan',
  'clinical-cases': 'Critical Case',
  'compliance-record': 'Compliance Record',
  me: 'Profile',
  'me-profile': 'Profile',
  'me-compliance-summary': 'My Compliance Record',
  'me-documents': 'My Documents',
  'me-notifications': 'Notifications',
  'me-signature': 'Digital Signature',
  'me-security': 'Account Security',
  'me-privacy-settings': 'Data Privacy Settings',
  'me-performance-stats': 'Performance Stats',
  'me-activity-logs': 'Activity Logs',
  'me-login-history': 'Login History',
  'me-devices': 'Registered Devices',
};

export function describe(action: string, entityType: string | null): string {
  const label = (entityType && ENTITY_LABELS[entityType]) || 'Record';
  if (action === 'LOGIN') return 'Secure Login Successful';
  if (action === 'LOGIN_FAILED') return 'Failed Login Attempt';
  if (action === 'LOGOUT') return 'Signed Out';
  if (action === 'ACCOUNT_CREATED') return 'Account Created';
  if (action === 'SIGNUP_REQUESTED') return 'Sign-up Code Requested';
  if (action === 'SIGNUP_CODE_FAILED') return 'Failed Sign-up Code Attempt';
  if (action === 'SIGNUP_ACCESS_REQUESTED') return 'Someone Asked to Be Added';
  if (entityType === 'signup-requests-approve' && action === 'UPDATE') return 'Accepted a Sign-up Request';
  if (entityType === 'signup-requests-reject' && action === 'UPDATE') return 'Rejected a Sign-up Request';
  if (action === 'PASSWORD_CHANGED') return 'Password Changed';
  if (action === 'PASSWORD_RESET') return 'Password Reset';
  if (action === 'PASSWORD_RESET_REQUESTED') return 'Password Reset Requested';
  if (action === 'PASSWORD_RESET_OTP_VERIFIED') return 'Password Reset Code Verified';
  if (action === 'PASSWORD_RESET_OTP_FAILED') return 'Failed Password Reset Code Attempt';
  if (action === 'PASSWORD_CHANGE_FAILED') return 'Failed Password Change Attempt';
  if (action === 'CRITICAL_CASE_CLOSED') return 'Closed a Critical Case';
  if (action === 'COMPLIANCE_SCAN') return 'Compliance Scan Run';
  // Checking an import file saves nothing; "Created ... Entry" would say it did.
  if (entityType === 'imports-check' && action === 'CREATE') return 'Checked a Health Record Import File';
  if (entityType === 'imports-commit' && action === 'CREATE') return 'Imported Health Records from a File';
  if (entityType === 'imports-check-staff' && action === 'CREATE') return 'Checked a Staff List File';
  if (entityType === 'imports-commit-staff' && action === 'CREATE') return 'Imported a Staff List from a File';
  if (action === 'ACCESS_DENIED') return `Blocked Access Attempt: ${label}`;
  if (action === 'FAILED_ACCESS') return `Failed to Access ${label}`;
  if (action === 'FAILED_CREATE') return `Failed to Create ${label} Entry`;
  if (action === 'FAILED_UPDATE') return `Failed to Update ${label}`;
  if (action === 'FAILED_DELETE') return `Failed to Delete ${label} Entry`;
  if (action === 'ACCESS') return `Accessed ${label}`;
  if (action === 'CREATE') return `Created ${label} Entry`;
  if (action === 'UPDATE') return `Updated ${label}`;
  if (action === 'DELETE') return `Deleted ${label} Entry`;
  return `${action} — ${label}`;
}

/** The kind a personal entry belongs to, in the paper's own three words. */
export function categoryOf(entityType: string | null): string {
  if (entityType === 'auth') return 'Logins';
  if (entityType === 'documents' || entityType === 'me-documents') return 'Document Access';
  if (entityType === 'me-notifications') return 'Notifications';
  return 'Account';
}

/** The sentences for the person's own log, keyed `entityType|action`. Anything not listed falls back to "<Kind> activity". */
const PERSONAL_SENTENCES: Record<string, string> = {
  'auth|LOGIN': 'You signed in',
  'auth|LOGIN_FAILED': 'A sign-in to your account failed',
  'auth|LOGOUT': 'You signed out',
  'auth|PASSWORD_CHANGED': 'You changed your password',
  'auth|PASSWORD_CHANGE_FAILED': 'A password change did not go through',
  'auth|PASSWORD_RESET_REQUESTED': 'You asked to reset your password',
  'auth|PASSWORD_RESET_OTP_VERIFIED': 'You entered the password reset code',
  'auth|PASSWORD_RESET_OTP_FAILED': 'A wrong password reset code was entered',
  'auth|PASSWORD_RESET': 'You reset your password',
  'auth|ACCOUNT_CREATED': 'Your account was created',
  'auth|SIGNUP_REQUESTED': 'You asked for a sign-up code',
  'auth|SIGNUP_CODE_FAILED': 'A wrong sign-up code was entered',
  'documents|ACCESS': 'You opened a document file',
  'documents|CREATE': 'You uploaded a document',
  'documents|UPDATE': 'You reviewed a document',
  'documents|ACCESS_DENIED': 'You were blocked from a document',
  'documents|FAILED_ACCESS': 'A document could not be opened',
  'documents|FAILED_CREATE': 'A document upload did not go through',
  'documents|FAILED_UPDATE': 'A document review did not go through',
  'me-documents|ACCESS': 'You opened your document history',
  'me-documents|FAILED_ACCESS': 'Your document history could not be opened',
  'me-documents|ACCESS_DENIED': 'You were blocked from your document history',
  'me-notifications|ACCESS': 'You opened your notifications',
  'me-notifications|UPDATE': 'You marked your notifications as read',
  'me-notifications|FAILED_ACCESS': 'Your notifications could not be opened',
  'me-notifications|FAILED_UPDATE': 'Your notifications could not be marked as read',
};

const PERSONAL_FALLBACKS: Record<string, string> = {
  Logins: 'Account activity',
  'Document Access': 'Document activity',
  Notifications: 'Notification activity',
};

/**
 * The person's own log, in plain sentences. {@link describe} stays as it is: it words the administrator's audit trail, which is
 * written for someone reading other people's actions ("Accessed Laboratory Documents").
 */
export function describePersonal(action: string, entityType: string | null): string {
  const sentence = PERSONAL_SENTENCES[`${entityType ?? ''}|${action}`];
  if (sentence) return sentence;
  return PERSONAL_FALLBACKS[categoryOf(entityType)] ?? 'Account activity';
}

function toItem(row: AuditLogRow): ActivityLogItem {
  return {
    title: describePersonal(row.action, row.entity_type),
    category: categoryOf(row.entity_type),
    time: row.timestamp,
    ip: row.ip_address,
    action: row.action,
    entityType: row.entity_type,
    entityRef: row.entity_id ? row.entity_id.replace(/-/g, '').slice(0, 6).toUpperCase() : null,
  };
}

@Injectable()
export class ActivityService {
  constructor(private readonly supabaseService: SupabaseService) {}

  async listActivityLogs(
    currentUser: EmployeeContext,
    limit = DEFAULT_ACTIVITY_LIMIT,
    beforeTimestamp?: string,
    beforeId?: string,
  ): Promise<ActivityLogPage> {
    const pageSize = Math.min(Math.max(1, limit), MAX_ACTIVITY_LIMIT);
    return this.readPage(currentUser, pageSize, beforeTimestamp, beforeId);
  }

  /**
   * The whole log in one answer, for "Download Data Log". The page-by-page route made the browser send one request per 30
   * rows (about 160 for a busy account) and ran out of time; here the server reads it in chunks and answers once. It reads
   * the same rows the screen lists (same filter, same order), so the file holds what the screen shows.
   */
  async exportActivityLogs(currentUser: EmployeeContext, maxRows = MAX_EXPORT_ROWS): Promise<ActivityLogExport> {
    const items: ActivityLogItem[] = [];
    let cursor: ActivityLogCursor | null = null;
    for (;;) {
      const take = Math.min(EXPORT_CHUNK_SIZE, maxRows - items.length);
      const page = await this.readPage(currentUser, take, cursor?.timestamp, cursor?.id);
      items.push(...page.items);
      cursor = page.nextCursor;
      if (!cursor) return { items, truncated: false };
      if (items.length >= maxRows) return { items, truncated: true };
    }
  }

  private async readPage(
    currentUser: EmployeeContext,
    pageSize: number,
    beforeTimestamp?: string,
    beforeId?: string,
  ): Promise<ActivityLogPage> {
    if (Boolean(beforeTimestamp) !== Boolean(beforeId)) {
      throw new BadRequestException('Both beforeTimestamp and beforeId are required for an activity cursor.');
    }

    let query = this.supabaseService
      .getClient()
      .from('audit_logs')
      .select('id, action, entity_type, entity_id, ip_address, user_agent, timestamp')
      .eq('actor_id', currentUser.id)
      .in('entity_type', [...PERSONAL_ENTITY_TYPES]);
    if (beforeTimestamp && beforeId) {
      query = query.or(`timestamp.lt.${beforeTimestamp},and(timestamp.eq.${beforeTimestamp},id.lt.${beforeId})`);
    }
    const { data, error } = await query
      .order('timestamp', { ascending: false })
      .order('id', { ascending: false })
      .limit(pageSize + 1)
      .returns<AuditLogRow[]>();
    if (error) throw error;

    const rows = data ?? [];
    const items = rows.slice(0, pageSize);
    return {
      items: items.map(toItem),
      nextCursor: rows.length > pageSize && items.length > 0
        ? { timestamp: items[items.length - 1].timestamp, id: items[items.length - 1].id }
        : null,
    };
  }

  async listLoginHistory(currentUser: EmployeeContext) {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('audit_logs')
      .select('id, action, entity_type, ip_address, user_agent, timestamp')
      .eq('actor_id', currentUser.id)
      .eq('action', 'LOGIN')
      .order('timestamp', { ascending: false })
      .limit(20)
      .returns<AuditLogRow[]>();
    if (error) throw error;

    return (data ?? []).map((row, index) => ({
      device: describeUserAgent(row.user_agent),
      ip: row.ip_address,
      time: row.timestamp,
      current: index === 0,
    }));
  }
}
