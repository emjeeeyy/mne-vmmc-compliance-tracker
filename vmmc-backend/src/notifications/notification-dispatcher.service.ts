import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { emailLinkAddress } from '../common/web-address';
import {
  EscalationRecipient,
  EscalationsService,
  OpenedEscalation,
} from '../escalations/escalations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { EmailChannel } from './channels/email.channel';
import { ChannelResult } from './channels/sms.channel';
import { SmsChannel } from './channels/sms.channel';
import {
  buildEventEmail,
  EventEmailParams,
} from './email-templates/event.template';
import { escalationNoticeMessage, escalationReason } from './escalation-notice';
import { smsText } from './sms-texts';
import { DispatchedEvent } from './types';

interface EmployeeRecipient {
  id: string;
  employee_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
}

/** What the email says for these notices; any other notice is emailed with its own message. Texts: sms-texts.ts. */
const SUBTYPE_LABELS: Record<string, string> = {
  WINDOW_OPENED: 'Your annual clearance window is now open.',
  CLEARANCE_RECORDED: 'Your medical clearance has been approved.',
  FIRST_REMINDER:
    'Reminder: your annual clearance window is open — please submit your results.',
  BIRTHDAY_DUE:
    'Your clearance is due by the end of this month — please submit your results as soon as possible.',
  WEEKLY_REMINDER: 'Reminder: your annual clearance is still pending.',
  OVERDUE_REMINDER:
    'Reminder: your annual clearance is overdue. Please submit your results as soon as possible.',
  THREE_MONTH_HR_NOTICE:
    'Your clearance is still not approved 3 months after your birthday, so it is flagged for follow-up. Please submit your results now.',
  SLA_BREACH:
    'Your clearance deadline has passed without an approved submission.',
  CLINICAL_ALERT: 'Your submitted result requires immediate clinical review.',
  MANUAL_REMINDER:
    'Reminder from TB DOTS: your annual clearance is overdue. Please submit your results as soon as possible.',
};

/** The one place that fans an event out to notifications/escalations — the classifier
 * calls this right after it writes an event; nothing else triggers dispatch. */
@Injectable()
export class NotificationDispatcherService {
  private readonly logger = new Logger(NotificationDispatcherService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly smsChannel: SmsChannel,
    private readonly emailChannel: EmailChannel,
    private readonly escalationsService: EscalationsService,
    private readonly configService: ConfigService,
  ) {}

  async handleEvent(event: DispatchedEvent) {
    const { data: employee } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('id, employee_id, full_name, email, phone')
      .eq('id', event.employee_id)
      .maybeSingle<EmployeeRecipient>();
    if (!employee) return;

    const body = SUBTYPE_LABELS[event.event_subtype] ?? event.message;
    // INFORMATIONAL (CLEARANCE_RECORDED; WINDOW_OPENED is legacy, no longer emitted) stays in-app only, deliberately —
    // these require no action, so emailing/texting every staff member for them would just
    // be noise. Only WARNING/EXCEPTION (anything that needs a response) goes out further.
    const channels: ('IN_APP' | 'SMS' | 'EMAIL')[] =
      event.event_type === 'INFORMATIONAL'
        ? ['IN_APP']
        : ['IN_APP', 'SMS', 'EMAIL'];

    // Only the email template's detail table needs this — fetched once here rather
    // than per-channel, and only when there's actually a compliance record to read from
    // (PEP/immunization/document-rejection events have none).
    let dueDate: string | null = null;
    if (event.compliance_record_id) {
      const { data: record } = await this.supabaseService
        .getClient()
        .from('compliance_records')
        .select('due_date')
        .eq('id', event.compliance_record_id)
        .maybeSingle<{ due_date: string }>();
      dueDate = record?.due_date ?? null;
    }

    for (const channel of channels) {
      await this.dispatchOne(channel, event, employee, body, dueDate);
    }

    if (event.event_type === 'EXCEPTION') {
      const opened = await this.escalationsService.createForEvent(event);
      // The person's own alert went out above. The people who have to act on it, the unit head and every administrator,
      // are told now, and only when this call really opened the escalation (a repeat finds it already open and tells no one).
      if (opened) await this.notifyEscalation(event, opened);
    }
  }

  /** Tells each person on an opened escalation, in the app and by email (no text message: the head's and administrators'
   * phone numbers are not kept for this, and the email already carries the link). One notice event per person, so each one's
   * bell, email and delivery record are their own. These notices are dispatched here, not through handleEvent, on purpose:
   * handleEvent opens an escalation for every EXCEPTION, and an escalation notice must never open another one. A failure
   * for one person is logged and does not stop the others, and never breaks the scan that raised the event. */
  private async notifyEscalation(
    event: DispatchedEvent,
    opened: OpenedEscalation,
  ) {
    for (const recipient of opened.recipients) {
      try {
        await this.notifyRecipient(event, opened, recipient);
      } catch (error) {
        this.logger.error(
          `Could not tell ${recipient.employeeId} about escalation ${opened.escalationId}: ${String(error)}`,
        );
      }
    }
  }

  private async notifyRecipient(
    event: DispatchedEvent,
    opened: OpenedEscalation,
    recipient: EscalationRecipient,
  ) {
    const message = escalationNoticeMessage({
      subtype: event.event_subtype,
      subject: opened.subject,
      recipientRole: recipient.role,
      dueDate: opened.dueDate,
    });
    const { data, error } = await this.supabaseService
      .getClient()
      .from('events')
      .insert({
        employee_id: recipient.id,
        compliance_record_id: null,
        event_type: 'EXCEPTION',
        event_subtype: 'ESCALATION_NOTICE',
        severity: 2,
        message,
        source: 'monitoring-engine',
        payload: {
          sourceId: opened.escalationId,
          subjectId: opened.subject.id,
          escalationEventId: event.id,
        },
      })
      .select(
        'id, employee_id, compliance_record_id, event_type, event_subtype, severity, message, detected_at',
      )
      .single();
    if (error) {
      this.logger.error(
        `Failed to record the escalation notice for ${recipient.employeeId}: ${error.message}`,
      );
      return;
    }

    const person: EmployeeRecipient = {
      id: recipient.id,
      employee_id: recipient.employeeId,
      full_name: recipient.fullName,
      email: recipient.email,
      phone: null,
    };
    const escalation: EventEmailParams['escalation'] = {
      subjectName: opened.subject.fullName,
      subjectEmployeeId: opened.subject.employeeId,
      departmentName: opened.subject.departmentName,
      reason: escalationReason(event.event_subtype),
      recipientRole: recipient.role,
    };
    for (const channel of ['IN_APP', 'EMAIL'] as const) {
      await this.dispatchOne(channel, data, person, message, null, escalation);
    }
  }

  /** Powers the Layout notification bell — the employee's own in-app notifications. */
  /** The number on the header bell, and nothing else: no message leaves the server, so this ask is not written to the
   * activity log (audit.interceptor.ts). Counted to 30, the length of the list; the bell shows "9+" long before that. */
  async countMineUnread(employeeId: string): Promise<{ unread: number }> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('notifications')
      .select('id')
      .eq('employee_id', employeeId)
      .eq('channel', 'IN_APP')
      .is('read_at', null)
      .limit(30);
    if (error) throw error;
    return { unread: (data ?? []).length };
  }

  async listMine(employeeId: string) {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('notifications')
      .select(
        'id, channel, status, sent_at, created_at, read_at, events!inner ( event_type, event_subtype, severity, message )',
      )
      .eq('employee_id', employeeId)
      .eq('channel', 'IN_APP')
      .order('created_at', { ascending: false })
      .limit(30);
    if (error) throw error;

    return (data ?? []).map((row) => {
      const event = Array.isArray(row.events) ? row.events[0] : row.events;
      return {
        id: row.id,
        status: row.status,
        sentAt: row.sent_at,
        createdAt: row.created_at,
        readAt: row.read_at,
        eventType: event?.event_type,
        eventSubtype: event?.event_subtype,
        severity: event?.severity,
        message: event?.message,
      };
    });
  }

  /** Marks only the caller's in-app notifications as read. Delivery outcomes remain unchanged. */
  async markMineRead(employeeId: string) {
    const readAt = new Date().toISOString();
    const { data, error } = await this.supabaseService
      .getClient()
      .from('notifications')
      .update({ read_at: readAt })
      .eq('employee_id', employeeId)
      .eq('channel', 'IN_APP')
      .is('read_at', null)
      .select('id');
    if (error) throw error;

    return { readAt, markedRead: data?.length ?? 0 };
  }

  private async dispatchOne(
    channel: 'IN_APP' | 'SMS' | 'EMAIL',
    event: DispatchedEvent,
    employee: EmployeeRecipient,
    body: string,
    dueDate: string | null,
    escalation?: EventEmailParams['escalation'],
  ) {
    let recipient: string | null;
    let result: ChannelResult;

    if (channel === 'IN_APP') {
      recipient = employee.employee_id;
      result = { status: 'SENT', providerRef: null, retryCount: 0 };
    } else if (channel === 'SMS') {
      recipient = employee.phone;
      // Never `body`: that is the email's wording, which can name a result, a vaccine or a reviewer's reason.
      result = recipient
        ? await this.smsChannel.send(recipient, smsText(event.event_subtype))
        : { status: 'SKIPPED', providerRef: null, retryCount: 0 };
    } else {
      recipient = employee.email;
      if (recipient) {
        const email = buildEventEmail({
          name: employee.full_name,
          employeeId: employee.employee_id,
          subtype: event.event_subtype,
          message: body,
          detectedAt: new Date(event.detected_at),
          dueDate,
          appBaseUrl: emailLinkAddress(
            this.configService.get<string>('APP_URL'),
            this.configService.get<string>('CORS_ORIGIN'),
          ),
          escalation,
        });
        result = await this.emailChannel.send(
          recipient,
          email.subject,
          email.text,
          email.html,
        );
      } else {
        result = { status: 'FAILED', providerRef: null, retryCount: 0 };
      }
    }

    const { error } = await this.supabaseService
      .getClient()
      .from('notifications')
      .insert({
        event_id: event.id,
        employee_id: employee.id,
        channel,
        recipient: recipient ?? (result.status === 'SKIPPED' ? 'no number on file' : 'unknown'),
        status: result.status,
        provider_ref: result.providerRef,
        retry_count: result.retryCount,
        sent_at:
          result.status === 'SENT' || result.status === 'LOGGED'
            ? new Date().toISOString()
            : null,
      });
    if (error)
      this.logger.error(
        `Failed to log ${channel} notification for event ${event.id}: ${error.message}`,
      );
  }
}
