import { escalationNoticeMessage, escalationReason } from './escalation-notice';

const subject = {
  fullName: 'Ana Reyes',
  employeeId: 'VMMC-26-0001',
  departmentName: 'Oncology',
};

describe('escalationNoticeMessage', () => {
  it('names the person, the department and the deadline, and tells a unit head to act from the dashboard', () => {
    expect(
      escalationNoticeMessage({
        subtype: 'SLA_BREACH',
        subject,
        recipientRole: 'UNIT_HEAD',
        dueDate: '2026-06-30',
      }),
    ).toBe(
      'Escalation opened for Ana Reyes (VMMC-26-0001, Oncology). The clearance deadline of Jun 30, 2026 has passed with no approved clearance. Please acknowledge it on your dashboard.',
    );
  });

  it('tells an administrator to act from Escalations in Notifications', () => {
    expect(
      escalationNoticeMessage({
        subtype: 'SLA_BREACH',
        subject,
        recipientRole: 'ADMIN',
        dueDate: '2026-06-30',
      }),
    ).toContain('Open Escalations in Notifications to follow it up.');
  });

  it('does not invent a date when the deadline is not known', () => {
    const text = escalationNoticeMessage({
      subtype: 'SLA_BREACH',
      subject,
      recipientRole: 'ADMIN',
      dueDate: null,
    });

    expect(text).toContain(
      'The clearance deadline has passed with no approved clearance.',
    );
    expect(text).not.toMatch(/undefined|null|Invalid/);
  });

  it('words the three-month notice and the clinical alert, and the clinical alert carries no result', () => {
    expect(
      escalationNoticeMessage({
        subtype: 'THREE_MONTH_HR_NOTICE',
        subject,
        recipientRole: 'ADMIN',
        dueDate: null,
      }),
    ).toContain('still no approved clearance 3 months after their birthday');
    const clinical = escalationNoticeMessage({
      subtype: 'CLINICAL_ALERT',
      subject,
      recipientRole: 'UNIT_HEAD',
      dueDate: '2026-06-30',
    });
    expect(clinical).toContain('A clinical alert is open and needs follow-up.');
    expect(clinical).not.toMatch(/positive|result|deadline/i);
  });

  it('falls back to a plain line for a kind it has no wording for', () => {
    expect(
      escalationNoticeMessage({
        subtype: 'SOMETHING_NEW',
        subject,
        recipientRole: 'ADMIN',
        dueDate: null,
      }),
    ).toContain('This needs follow-up.');
  });
});

describe('escalationReason', () => {
  it('gives one short reason per kind of Exception event', () => {
    expect(escalationReason('SLA_BREACH')).toBe(
      'Missed the annual clearance deadline',
    );
    expect(escalationReason('THREE_MONTH_HR_NOTICE')).toBe(
      'No approved clearance 3 months after the birthday',
    );
    expect(escalationReason('CLINICAL_ALERT')).toBe('Clinical alert open');
    expect(escalationReason('SOMETHING_NEW')).toBe('Follow-up needed');
  });
});
