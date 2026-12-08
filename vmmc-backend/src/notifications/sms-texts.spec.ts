import { SMS_TEXTS, smsText } from './sms-texts';

/** iProg puts the account's header above every message, and it counts toward the 160 characters of one text. */
const HEADER = 'VMMC TB DOTS\n\n';
const FALLBACK = 'You have a new notice. Please open the VMMC app.';

/** Every notice that goes out as a text (the WARNING and EXCEPTION ones; escalation notices do not). */
const TEXTED = [
  'FIRST_REMINDER',
  'BIRTHDAY_DUE',
  'WEEKLY_REMINDER',
  'OVERDUE_REMINDER',
  'THREE_MONTH_HR_NOTICE',
  'SLA_BREACH',
  'MANUAL_REMINDER',
  'CLINICAL_ALERT',
  'PEP_FOLLOWUP_MISSED',
  'IMMUNIZATION_OVERDUE',
  'DOCUMENT_REJECTED',
  'HEPB_TITER_FOLLOW_UP',
];

describe('what a text message says', () => {
  it('has its own wording for every notice that is texted', () => {
    expect(Object.keys(SMS_TEXTS).sort()).toEqual([...TEXTED].sort());
  });

  it.each([...TEXTED, 'SOMETHING_NEW'])(
    '%s fits in one text, header included, in plain characters',
    (subtype) => {
      expect((HEADER + smsText(subtype)).length).toBeLessThanOrEqual(160);
      expect(smsText(subtype)).toMatch(/^[A-Za-z0-9 .,:'-]+$/);
    },
  );

  // "TB DOTS" is the program's name (already in the header); "TB" on its own would be about the illness.
  it.each(TEXTED)(
    '%s names no illness, test, result or exposure',
    (subtype) => {
      expect(smsText(subtype)).not.toMatch(
        /tuberculosis|\bTB\b(?! DOTS)|hep|titer|x-?ray|genexpert|sputum|positive|negative|infiltrate|clinical|restrict|prophylaxis|exposure|needle|influenza/i,
      );
    },
  );

  it('gives a notice it has no wording for a plain line', () => {
    expect(smsText('SOMETHING_NEW')).toBe(FALLBACK);
  });

  // It is sent 90 days after the birthday. It used to say "3 months past your deadline", which is up to a month more.
  it('counts the three months from the birthday, which is when the notice is sent', () => {
    expect(smsText('THREE_MONTH_HR_NOTICE')).toBe(
      'Your clearance is still not approved 3 months after your birthday, so it is flagged for follow-up. Please submit your results now.',
    );
  });

  // The deadline is the end of the birth month (the paper's rule). This one used to say "due today".
  it('gives the end of the month, not the birthday, as the deadline', () => {
    expect(smsText('BIRTHDAY_DUE')).toBe(
      'Your clearance is due by the end of this month. Please submit your results as soon as possible.',
    );
  });

  it('says "overdue" in the weekly reminder after the deadline', () => {
    expect(smsText('OVERDUE_REMINDER')).toBe(
      'Reminder: your annual clearance is overdue. Please submit your results as soon as possible.',
    );
  });

  it('tells someone with an urgent result whom to contact', () => {
    expect(smsText('CLINICAL_ALERT')).toBe(
      'Urgent: please contact TB DOTS today. Details are in the VMMC app.',
    );
  });
});
