import { wrapEmail, COLORS } from './layout';
import {
  badge,
  ctaButton,
  detailTable,
  greeting,
  heading,
  sectionPad,
  DetailRow,
  Tier,
} from './components';
import { BuiltEmail } from './otp.template';

export interface EventEmailParams {
  name: string;
  employeeId: string;
  subtype: string;
  message: string;
  detectedAt: Date;
  dueDate?: string | null;
  appBaseUrl: string;
  /** Only for ESCALATION_NOTICE: who the escalation is about, and which role the reader holds (it decides where the button goes). */
  escalation?: {
    subjectName: string;
    subjectEmployeeId: string;
    departmentName: string;
    reason: string;
    recipientRole: 'UNIT_HEAD' | 'ADMIN';
  };
}

function formatDate(value: string | Date): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Manila',
  });
}

interface SubtypeContent {
  subject: string | ((p: EventEmailParams) => string);
  tier: Tier;
  badgeLabel: string;
  headline: string;
  rows: (p: EventEmailParams) => DetailRow[];
  cta: (p: EventEmailParams) => { label: string; href: string; color?: string };
}

const SUBTYPE_CONTENT: Record<string, SubtypeContent> = {
  FIRST_REMINDER: {
    subject: 'Your VMMC clearance window is open',
    tier: 'warning',
    badgeLabel: 'Reminder',
    headline: 'Your clearance window is open',
    rows: (p) => [
      { label: 'Window Opened', value: formatDate(p.detectedAt) },
      {
        label: 'Deadline (Your Birth Month)',
        value: p.dueDate ? formatDate(p.dueDate) : '—',
      },
    ],
    cta: (p) => ({
      label: 'Upload Your Results',
      href: `${p.appBaseUrl}/upload`,
    }),
  },
  BIRTHDAY_DUE: {
    subject: 'Your VMMC clearance is due by the end of this month',
    tier: 'warning',
    badgeLabel: 'Due This Month',
    headline: 'Your clearance is due by the end of this month',
    rows: (p) => [
      {
        label: 'Deadline (Your Birth Month)',
        value: p.dueDate ? formatDate(p.dueDate) : '—',
        emphasis: 'danger',
      },
      { label: 'Reminder Sent', value: formatDate(p.detectedAt) },
    ],
    cta: (p) => ({
      label: 'Upload Your Results',
      href: `${p.appBaseUrl}/upload`,
    }),
  },
  MANUAL_REMINDER: {
    subject: 'Reminder from VMMC TB DOTS',
    tier: 'exception',
    badgeLabel: 'Follow-up',
    headline: 'TB DOTS is following up on your clearance',
    rows: (p) => [
      { label: 'Employee', value: p.employeeId },
      {
        label: 'Deadline',
        value: p.dueDate ? formatDate(p.dueDate) : formatDate(p.detectedAt),
        emphasis: 'danger',
      },
      { label: 'Reminder Sent', value: formatDate(p.detectedAt) },
    ],
    cta: (p) => ({
      label: 'Upload Your Results',
      href: `${p.appBaseUrl}/upload`,
    }),
  },
  WEEKLY_REMINDER: {
    subject: 'Your VMMC clearance is still pending',
    tier: 'warning',
    badgeLabel: 'Still Pending',
    headline: 'Your annual clearance is still pending',
    rows: (p) => [
      { label: 'Reminder Sent', value: formatDate(p.detectedAt) },
      { label: 'Current Status', value: 'Non-Compliant' },
    ],
    cta: (p) => ({
      label: 'Upload Your Results',
      href: `${p.appBaseUrl}/upload`,
    }),
  },
  OVERDUE_REMINDER: {
    subject: 'Reminder: your VMMC clearance is overdue',
    tier: 'exception',
    badgeLabel: 'Overdue',
    headline: 'Your annual clearance is overdue',
    rows: (p) => [
      {
        label: 'Deadline',
        value: p.dueDate ? formatDate(p.dueDate) : '—',
        emphasis: 'danger',
      },
      { label: 'Reminder Sent', value: formatDate(p.detectedAt) },
    ],
    cta: (p) => ({
      label: 'Upload Your Results',
      href: `${p.appBaseUrl}/upload`,
    }),
  },
  THREE_MONTH_HR_NOTICE: {
    subject: 'Action required: clearance still not approved',
    tier: 'exception',
    badgeLabel: '3 Months After Birthday',
    headline: 'Your clearance is still not approved',
    rows: (p) => [
      { label: 'Flagged On', value: formatDate(p.detectedAt) },
      { label: 'Status', value: 'Flagged for follow-up' },
    ],
    cta: (p) => ({
      label: 'Upload Your Results',
      href: `${p.appBaseUrl}/upload`,
    }),
  },
  SLA_BREACH: {
    subject: 'Your VMMC clearance deadline has passed',
    tier: 'exception',
    badgeLabel: 'Action Required',
    headline: 'Your clearance deadline has passed',
    rows: (p) => [
      { label: 'Employee', value: p.employeeId },
      {
        label: 'Deadline',
        value: p.dueDate ? formatDate(p.dueDate) : formatDate(p.detectedAt),
        emphasis: 'danger',
      },
    ],
    cta: (p) => ({
      label: 'View Compliance Record',
      href: `${p.appBaseUrl}/compliance`,
    }),
  },
  CLINICAL_ALERT: {
    subject: 'Urgent: your result requires clinical review',
    tier: 'exception',
    badgeLabel: 'Urgent · Clinical Review',
    headline: 'Your result requires immediate review',
    rows: () => [
      { label: 'Clinical Status', value: 'Critical', emphasis: 'danger' },
      { label: 'Flagged On', value: formatDate(new Date()) },
    ],
    cta: (p) => ({
      label: 'Contact an Administrator',
      href: `${p.appBaseUrl}/compliance`,
      color: COLORS.red,
    }),
  },
  PEP_FOLLOWUP_MISSED: {
    subject: 'Your post-exposure follow-up is overdue',
    tier: 'warning',
    badgeLabel: 'Follow-Up Overdue',
    headline: 'Your post-exposure follow-up is overdue',
    rows: (p) => [{ label: 'Flagged On', value: formatDate(p.detectedAt) }],
    cta: (p) => ({
      label: 'Schedule Follow-Up',
      href: `${p.appBaseUrl}/upload`,
    }),
  },
  IMMUNIZATION_OVERDUE: {
    subject: 'Your next vaccine dose is overdue',
    tier: 'warning',
    badgeLabel: 'Dose Overdue',
    headline: 'Your next vaccine dose is overdue',
    rows: (p) => [{ label: 'Flagged On', value: formatDate(p.detectedAt) }],
    cta: (p) => ({ label: 'Schedule Dose', href: `${p.appBaseUrl}/upload` }),
  },
  // Sent to the unit head and to every administrator, never to the staff member it is about. It names the person and the
  // reason only: no result, no document, no clinical detail, because an email can be forwarded or read on a shared screen.
  ESCALATION_NOTICE: {
    subject: (p) =>
      `VMMC escalation: ${p.escalation?.subjectName ?? 'a staff member'} needs follow-up`,
    tier: 'exception',
    badgeLabel: 'Escalation',
    headline: 'An escalation needs your attention',
    rows: (p) => [
      {
        label: 'Staff Member',
        value: p.escalation
          ? `${p.escalation.subjectName} (${p.escalation.subjectEmployeeId})`
          : p.employeeId,
      },
      { label: 'Department', value: p.escalation?.departmentName ?? '—' },
      {
        label: 'Reason',
        value: p.escalation?.reason ?? 'Follow-up needed',
        emphasis: 'danger',
      },
      { label: 'Raised On', value: formatDate(p.detectedAt) },
    ],
    cta: (p) =>
      p.escalation?.recipientRole === 'UNIT_HEAD'
        ? { label: 'Review & Acknowledge', href: `${p.appBaseUrl}/dashboard` }
        : { label: 'Open Escalations', href: `${p.appBaseUrl}/notifications` },
  },
  // Only the non-reactive case is emailed; a reactive result is told in the app alone. The email does not name the result:
  // it can be forwarded or read on a shared screen.
  HEPB_TITER_FOLLOW_UP: {
    subject: 'Your Hep B titer needs a follow-up',
    tier: 'warning',
    badgeLabel: 'Follow-Up Needed',
    headline: 'Your Hep B titer needs a follow-up',
    rows: (p) => [{ label: 'Reviewed On', value: formatDate(p.detectedAt) }],
    cta: (p) => ({
      label: 'View My Health Profile',
      href: `${p.appBaseUrl}/dashboard`,
    }),
  },
  DOCUMENT_REJECTED: {
    subject: "Your submitted result wasn't approved",
    tier: 'exception',
    badgeLabel: 'Resubmission Needed',
    headline: "Your submitted result wasn't approved",
    rows: (p) => [{ label: 'Reviewed On', value: formatDate(p.detectedAt) }],
    cta: (p) => ({
      label: 'Resubmit Your Results',
      href: `${p.appBaseUrl}/upload`,
    }),
  },
};

/** Generic, safe fallback for any subtype without a designed template above —
 * degrades to a plain readable email rather than throwing, since a new event
 * subtype shipping without matching email design shouldn't break delivery. */
const FALLBACK_CONTENT: SubtypeContent = {
  subject: 'VMMC TB DOTS Notification',
  tier: 'warning',
  badgeLabel: 'Notice',
  headline: 'You have a new notification',
  rows: (p) => [{ label: 'Detected', value: formatDate(p.detectedAt) }],
  cta: (p) => ({ label: 'Open VMMC Surveillance', href: p.appBaseUrl }),
};

export function buildEventEmail(params: EventEmailParams): BuiltEmail {
  const content = SUBTYPE_CONTENT[params.subtype] ?? FALLBACK_CONTENT;
  const cta = content.cta(params);
  const accentColor =
    content.tier === 'exception' ? COLORS.redAccent : undefined;

  const bodyHtml = `
    <div ${sectionPad('28px 32px 8px')}>
      ${badge(content.badgeLabel, content.tier)}
      ${heading(content.headline)}
      ${greeting(params.name, params.message)}
    </div>
    <div ${sectionPad('0 32px 28px')}>
      ${detailTable(content.rows(params), content.tier === 'exception' ? 'exception' : undefined)}
    </div>
    <div ${sectionPad('0 32px 32px')} align="center">
      ${ctaButton(cta.label, cta.href, cta.color)}
    </div>
  `;

  return {
    subject:
      typeof content.subject === 'function'
        ? content.subject(params)
        : content.subject,
    html: wrapEmail({ accentColor, bodyHtml }),
    text: `Hi ${params.name},\n\n${params.message}\n\nOpen VMMC Surveillance: ${cta.href}`,
  };
}
