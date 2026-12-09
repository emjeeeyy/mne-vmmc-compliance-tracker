import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { EmployeeContext } from '../auth/types/role';
import { ACTIVE_STATUS } from '../common/employment-status';
import { daysFromTo, todayInManila } from '../common/manila-date';
import { readPages } from '../common/read-pages';

interface EventRow {
  id: string;
  employee_id: string;
  compliance_record_id: string | null;
  event_subtype: string;
}

interface EscalationEventEmbed {
  event_type: string;
  event_subtype: string;
  severity: number;
  message: string;
}

interface EscalationEmployeeEmbed {
  id: string;
  employee_id: string;
  full_name: string;
}

interface EscalationRow {
  id: string;
  status: string;
  breach_duration_days: number | null;
  acknowledged_at: string | null;
  resolved_at: string | null;
  created_at: string;
  events: EscalationEventEmbed | EscalationEventEmbed[];
  employee: EscalationEmployeeEmbed | EscalationEmployeeEmbed[];
  escalated_to: EscalationEmployeeEmbed | EscalationEmployeeEmbed[];
}

/** A person who must be told that an escalation was opened. `role` decides where they act: a unit head from their
 * dashboard, an administrator from Escalations in Notifications. */
export interface EscalationRecipient {
  id: string;
  employeeId: string;
  fullName: string;
  email: string | null;
  role: 'UNIT_HEAD' | 'ADMIN';
}

/** What createForEvent hands back when it really opened a new escalation, so the dispatcher can tell the right people. */
export interface OpenedEscalation {
  escalationId: string;
  subject: {
    id: string;
    employeeId: string;
    fullName: string;
    departmentName: string;
  };
  dueDate: string | null;
  recipients: EscalationRecipient[];
}

interface PersonRow {
  id: string;
  employee_id: string;
  full_name: string;
  email: string | null;
  role: string;
}

interface SubjectRow {
  id: string;
  employee_id: string;
  full_name: string;
  department_id: string;
}

const PERSON_COLUMNS = 'id, employee_id, full_name, email, role';

const toRecipient = (row: PersonRow): EscalationRecipient => ({
  id: row.id,
  employeeId: row.employee_id,
  fullName: row.full_name,
  email: row.email,
  role: row.role === 'ADMIN' ? 'ADMIN' : 'UNIT_HEAD',
});

@Injectable()
export class EscalationsService {
  private readonly logger = new Logger(EscalationsService.name);

  constructor(private readonly supabaseService: SupabaseService) {}

  /**
   * Called once per EXCEPTION event. Opens the escalation and says who has to be told: the person's unit head AND every
   * active administrator (paper pp.10 and 50: "an escalation is opened for the Department Head and the TB DOTS
   * Administrator"). Returns null when nothing new was opened (the event was already escalated, or it failed), so a repeat
   * call never tells anyone twice: event_id is UNIQUE on escalations.
   *
   * Two cases the old code got wrong. A department with no unit head (or an inactive one) opened NO escalation at all, so
   * the administrator never saw the breach; it now goes to the first active administrator. And a unit head who was the
   * overdue person was escalated to themselves; they are now skipped like any other subject, and an administrator takes it.
   */
  async createForEvent(event: EventRow): Promise<OpenedEscalation | null> {
    const client = this.supabaseService.getClient();

    const { data: subject } = await client
      .from('employees')
      .select('id, employee_id, full_name, department_id')
      .eq('id', event.employee_id)
      .maybeSingle<SubjectRow>();
    if (!subject) return null;

    const { data: department } = await client
      .from('departments')
      .select('name, unit_head_id')
      .eq('id', subject.department_id)
      .maybeSingle<{ name: string; unit_head_id: string | null }>();

    const head = await this.findActiveHead(
      department?.unit_head_id ?? null,
      subject.id,
    );
    const admins = await this.findActiveAdmins(subject.id);

    // The head first, then the administrators, each person once (a head who is also an administrator is told once).
    const recipients = [...(head ? [head] : []), ...admins].filter(
      (r, i, all) => all.findIndex((o) => o.id === r.id) === i,
    );
    const owner = head ?? admins[0] ?? null;
    if (!owner) {
      this.logger.error(
        `No unit head or administrator to escalate to for employee ${event.employee_id} (event ${event.id}).`,
      );
      return null;
    }
    if (!head) {
      this.logger.warn(
        `No active unit head for the department of employee ${event.employee_id}; escalating to an administrator.`,
      );
    }

    const { dueDate, breachDurationDays } = await this.readDeadline(event);

    const { data: created, error } = await client
      .from('escalations')
      .insert({
        event_id: event.id,
        employee_id: event.employee_id,
        escalated_to_id: owner.id,
        status: 'OPEN',
        breach_duration_days: breachDurationDays,
      })
      .select('id')
      .single<{ id: string }>();
    // Unique violation on event_id just means this exact event was already escalated, and whoever did it told the people.
    if (error) {
      if (error.code !== '23505')
        this.logger.error(
          `Failed to create escalation for event ${event.id}: ${error.message}`,
        );
      return null;
    }

    return {
      escalationId: created.id,
      subject: {
        id: subject.id,
        employeeId: subject.employee_id,
        fullName: subject.full_name,
        departmentName: department?.name ?? 'Unassigned',
      },
      dueDate,
      recipients,
    };
  }

  /** The department's unit head, if they are active and are not the person the escalation is about. */
  private async findActiveHead(
    unitHeadId: string | null,
    subjectId: string,
  ): Promise<EscalationRecipient | null> {
    if (!unitHeadId || unitHeadId === subjectId) return null;
    const { data } = await this.supabaseService
      .getClient()
      .from('employees')
      .select(PERSON_COLUMNS)
      .eq('id', unitHeadId)
      .eq('employment_status', ACTIVE_STATUS)
      .maybeSingle<PersonRow>();
    return data ? toRecipient(data) : null;
  }

  /** Every active administrator except the person the escalation is about, oldest account first (so "the first one" is stable). */
  private async findActiveAdmins(
    subjectId: string,
  ): Promise<EscalationRecipient[]> {
    const { data } = await this.supabaseService
      .getClient()
      .from('employees')
      .select(PERSON_COLUMNS)
      .eq('role', 'ADMIN')
      .eq('employment_status', ACTIVE_STATUS)
      .neq('id', subjectId)
      .order('created_at', { ascending: true })
      .returns<PersonRow[]>();
    return (data ?? []).map(toRecipient);
  }

  /** The record's deadline, and for an overdue breach how many days late it already is. */
  private async readDeadline(
    event: EventRow,
  ): Promise<{ dueDate: string | null; breachDurationDays: number | null }> {
    if (!event.compliance_record_id)
      return { dueDate: null, breachDurationDays: null };
    const { data: record } = await this.supabaseService
      .getClient()
      .from('compliance_records')
      .select('due_date')
      .eq('id', event.compliance_record_id)
      .maybeSingle<{ due_date: string }>();
    if (!record) return { dueDate: null, breachDurationDays: null };
    const lateDays = Math.max(0, daysFromTo(record.due_date, todayInManila()));
    return {
      dueDate: record.due_date,
      breachDurationDays:
        event.event_subtype === 'SLA_BREACH' ? lateDays : null,
    };
  }

  async findAll(currentUser: EmployeeContext) {
    const client = this.supabaseService.getClient();
    if (currentUser.role !== 'UNIT_HEAD' && currentUser.role !== 'ADMIN') {
      throw new ForbiddenException(
        'You do not have permission to view escalations.',
      );
    }

    // A page at a time: the database answers at most 1,000 rows to one request and says nothing when it cuts, and the list is
    // newest first, so the rows cut off would be the oldest, which may be the ones nobody has answered (HANDOFF row 34). The
    // id after the date keeps the order the same from one page to the next.
    let data: EscalationRow[];
    try {
      data = await readPages<EscalationRow>((from, to) => {
        let query = client
          .from('escalations')
          .select(
            `id, status, breach_duration_days, acknowledged_at, resolved_at, created_at,
         events!inner ( event_type, event_subtype, severity, message ),
         employee:employees!escalations_employee_id_fkey ( id, employee_id, full_name ),
         escalated_to:employees!escalations_escalated_to_id_fkey ( id, employee_id, full_name )`,
          )
          .order('created_at', { ascending: false })
          .order('id');
        if (currentUser.role === 'UNIT_HEAD') {
          query = query.eq('escalated_to_id', currentUser.id);
        }
        return query.range(from, to).returns<EscalationRow[]>();
      });
    } catch (error) {
      throw new BadRequestException(
        (error as { message?: string } | null)?.message ?? 'Could not read the escalations.',
      );
    }

    return data.map((row) => {
      const event = Array.isArray(row.events) ? row.events[0] : row.events;
      const employee = Array.isArray(row.employee)
        ? row.employee[0]
        : row.employee;
      const escalatedTo = Array.isArray(row.escalated_to)
        ? row.escalated_to[0]
        : row.escalated_to;
      const timeToAckMinutes = row.acknowledged_at
        ? Math.round(
            (new Date(row.acknowledged_at).getTime() -
              new Date(row.created_at).getTime()) /
              60_000,
          )
        : null;
      return {
        id: row.id,
        status: row.status,
        breachDurationDays: row.breach_duration_days,
        acknowledgedAt: row.acknowledged_at,
        resolvedAt: row.resolved_at,
        createdAt: row.created_at,
        timeToAckMinutes,
        event: {
          type: event?.event_type,
          subtype: event?.event_subtype,
          severity: event?.severity,
          message: event?.message,
        },
        employee: {
          id: employee?.id,
          employeeId: employee?.employee_id,
          fullName: employee?.full_name,
        },
        escalatedTo: {
          id: escalatedTo?.id,
          employeeId: escalatedTo?.employee_id,
          fullName: escalatedTo?.full_name,
        },
      };
    });
  }

  /** The unit head the escalation was sent to acknowledges it ("I have seen this and I am on it"); an administrator can
   * acknowledge any of them, for a department whose head is away or has none. */
  async acknowledge(currentUser: EmployeeContext, id: string) {
    return this.transition(
      currentUser,
      id,
      { acknowledged_at: new Date().toISOString(), status: 'ACKNOWLEDGED' },
      ['OPEN'],
    );
  }

  /** Only an administrator closes an escalation. A unit head can see and acknowledge it, but whether the underlying
   * problem is dealt with is the administrator's call (team decision, 5 December 2026; the paper gives "Escalations
   * acknowledgment and resolution" to the System Administrator, §3.3.1.1). */
  async resolve(currentUser: EmployeeContext, id: string) {
    if (currentUser.role !== 'ADMIN') {
      throw new ForbiddenException(
        'Only an administrator can resolve an escalation.',
      );
    }
    return this.transition(
      currentUser,
      id,
      { resolved_at: new Date().toISOString(), status: 'RESOLVED' },
      ['OPEN', 'ACKNOWLEDGED'],
    );
  }

  /** Resolves the open clinical-alert escalations of one record, for when its Critical case is closed with the physician's
   * clearance: the alert they were opened for no longer applies. Other escalations of the same record (a missed deadline)
   * are left as they are. Returns how many were resolved. This is the system acting after an administrator closed the
   * case, so it does not check a role itself: the caller already did. */
  async resolveForRecord(recordId: string): Promise<number> {
    const client = this.supabaseService.getClient();
    const { data: alerts, error } = await client
      .from('events')
      .select('id')
      .eq('compliance_record_id', recordId)
      .eq('event_subtype', 'CLINICAL_ALERT')
      .returns<{ id: string }[]>();
    if (error) throw error;
    const eventIds = (alerts ?? []).map((alert) => alert.id);
    if (eventIds.length === 0) return 0;

    const { data: resolved, error: updateError } = await client
      .from('escalations')
      .update({ resolved_at: new Date().toISOString(), status: 'RESOLVED' })
      .in('event_id', eventIds)
      .in('status', ['OPEN', 'ACKNOWLEDGED'])
      .select('id')
      .returns<{ id: string }[]>();
    if (updateError) throw updateError;
    return resolved?.length ?? 0;
  }

  private async transition(
    currentUser: EmployeeContext,
    id: string,
    patch: Record<string, string>,
    allowedFrom: string[],
  ) {
    const client = this.supabaseService.getClient();
    const { data: escalation, error: findError } = await client
      .from('escalations')
      .select('id, status, escalated_to_id')
      .eq('id', id)
      .maybeSingle();
    if (findError) throw new BadRequestException(findError.message);
    if (!escalation) throw new NotFoundException('Escalation not found.');

    if (
      currentUser.role !== 'ADMIN' &&
      escalation.escalated_to_id !== currentUser.id
    ) {
      throw new ForbiddenException(
        'You do not have permission to act on this escalation.',
      );
    }
    if (!allowedFrom.includes(escalation.status)) {
      throw new BadRequestException(
        `Cannot transition from status "${escalation.status}".`,
      );
    }

    const { error } = await client
      .from('escalations')
      .update(patch)
      .eq('id', id);
    if (error) throw new BadRequestException(error.message);
    return { message: 'Updated.' };
  }
}
