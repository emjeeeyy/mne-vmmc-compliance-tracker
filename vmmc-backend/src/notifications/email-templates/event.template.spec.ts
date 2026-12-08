import { buildEventEmail, EventEmailParams } from './event.template';

const base: EventEmailParams = {
  name: 'Dr. Santos',
  employeeId: 'VMMC-26-0100',
  subtype: 'ESCALATION_NOTICE',
  message:
    'Escalation opened for Ana Reyes (VMMC-26-0001, Oncology). Please acknowledge it on your dashboard.',
  detectedAt: new Date('2026-07-01T02:00:00.000Z'),
  appBaseUrl: 'https://vmmc.example.test',
  escalation: {
    subjectName: 'Ana Reyes',
    subjectEmployeeId: 'VMMC-26-0001',
    departmentName: 'Oncology',
    reason: 'Missed the annual clearance deadline',
    recipientRole: 'UNIT_HEAD',
  },
};

describe('buildEventEmail: escalation notice', () => {
  it('names the person in the subject and lists who, which department, why and when', () => {
    const email = buildEventEmail(base);

    expect(email.subject).toBe('VMMC escalation: Ana Reyes needs follow-up');
    expect(email.html).toContain('Ana Reyes (VMMC-26-0001)');
    expect(email.html).toContain('Oncology');
    expect(email.html).toContain('Missed the annual clearance deadline');
    expect(email.html).toContain('Jul 01, 2026');
    expect(email.text).toContain('Escalation opened for Ana Reyes');
  });

  it('sends a unit head to their dashboard and an administrator to Notifications', () => {
    const head = buildEventEmail(base);
    const admin = buildEventEmail({
      ...base,
      escalation: { ...base.escalation!, recipientRole: 'ADMIN' },
    });

    expect(head.html).toContain('https://vmmc.example.test/dashboard');
    expect(head.html).not.toContain('https://vmmc.example.test/notifications');
    expect(admin.html).toContain('https://vmmc.example.test/notifications');
    expect(admin.html).not.toContain('https://vmmc.example.test/dashboard');
  });

  it('still reads sensibly if the escalation details are missing', () => {
    const email = buildEventEmail({ ...base, escalation: undefined });

    expect(email.subject).toBe(
      'VMMC escalation: a staff member needs follow-up',
    );
  });

  it('shows another person’s name as text, so a name someone set for themselves cannot add a link or a tag', () => {
    const hostile =
      '<a href="https://evil.test/login">Sign in</a><script>alert(1)</script>';
    const email = buildEventEmail({
      ...base,
      message: `Escalation opened for ${hostile}.`,
      escalation: {
        ...base.escalation!,
        subjectName: hostile,
        departmentName: '<b>Oncology</b>',
      },
    });

    expect(email.html).not.toContain('<a href="https://evil.test/login">');
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<b>Oncology</b>');
    expect(email.html).toContain(
      '&lt;a href=&quot;https://evil.test/login&quot;&gt;',
    );
  });
});

describe('buildEventEmail: the existing notices are unchanged in meaning', () => {
  it('still builds the overdue notice for the staff member', () => {
    const email = buildEventEmail({
      name: 'Ana Reyes',
      employeeId: 'VMMC-26-0001',
      subtype: 'SLA_BREACH',
      message:
        'Your clearance deadline has passed without an approved submission.',
      detectedAt: new Date('2026-07-01T02:00:00.000Z'),
      dueDate: '2026-06-30',
      appBaseUrl: 'https://vmmc.example.test',
    });

    expect(email.subject).toBe('Your VMMC clearance deadline has passed');
    expect(email.html).toContain('Hi Ana Reyes,');
    expect(email.html).toContain('Jun 30, 2026');
  });

  it('keeps an apostrophe readable once text is escaped', () => {
    const email = buildEventEmail({
      name: "Ana O'Brien",
      employeeId: 'VMMC-26-0001',
      subtype: 'THREE_MONTH_HR_NOTICE',
      message: "You've been non-compliant for 3 months.",
      detectedAt: new Date('2026-07-01T02:00:00.000Z'),
      appBaseUrl: 'https://vmmc.example.test',
    });

    expect(email.html).toContain('Hi Ana O&#39;Brien,');
    expect(email.text).toContain("Hi Ana O'Brien,"); // the plain-text part is not HTML, so it is not escaped
  });
});

describe('buildEventEmail: Hep B titer follow-up', () => {
  const titer: EventEmailParams = {
    name: 'Ana Reyes',
    employeeId: 'VMMC-26-0001',
    subtype: 'HEPB_TITER_FOLLOW_UP',
    message:
      'Your Hep B titer was reviewed and needs a follow-up. Please speak with an administrator or your physician about the next step.',
    detectedAt: new Date('2026-07-01T02:00:00.000Z'),
    appBaseUrl: 'https://vmmc.example.test',
  };

  it('has its own subject, headline and date, and sends the person to their health profile', () => {
    const email = buildEventEmail(titer);

    expect(email.subject).toBe('Your Hep B titer needs a follow-up');
    expect(email.html).toContain('Follow-Up Needed');
    expect(email.html).toContain('Jul 01, 2026');
    expect(email.html).toContain('https://vmmc.example.test/dashboard');
    expect(email.text).toContain(
      'Please speak with an administrator or your physician',
    );
  });

  it('does not name the result anywhere in the email', () => {
    const email = buildEventEmail(titer);

    expect(email.subject).not.toMatch(/reactive|immune/i);
    expect(email.html).not.toMatch(/reactive|immune/i);
    expect(email.text).not.toMatch(/reactive|immune/i);
  });
});

describe('buildEventEmail: manual reminder and clinical alert name the program, not an office', () => {
  // The client has not confirmed that a "TB DOTS Unit" or "TB DOTS Office" exists (PAPER_REQUIREMENTS.md section 8).
  const UNCONFIRMED = /TB DOTS (Unit|Office)|TB (Data )?Head/i;
  const common = {
    name: 'Ana Reyes',
    employeeId: 'VMMC-26-0001',
    detectedAt: new Date('2026-07-01T02:00:00.000Z'),
    appBaseUrl: 'https://vmmc.example.test',
  };

  it('the reminder an administrator sends comes from TB DOTS', () => {
    const email = buildEventEmail({
      ...common,
      subtype: 'MANUAL_REMINDER',
      message: 'Manual reminder sent by TB DOTS: annual clearance overdue.',
      dueDate: '2026-06-30T00:00:00.000Z',
    });

    expect(email.subject).toBe('Reminder from VMMC TB DOTS');
    expect(email.html).toContain('TB DOTS is following up on your clearance');
    expect(email.html).toContain('Jun 30, 2026');
    expect(email.text).toContain('Manual reminder sent by TB DOTS');
    expect(`${email.subject} ${email.html} ${email.text}`).not.toMatch(
      UNCONFIRMED,
    );
  });

  it('the clinical alert sends the person to an administrator, and does not name the test or call the result positive', () => {
    const email = buildEventEmail({
      ...common,
      subtype: 'CLINICAL_ALERT',
      message: 'Your submitted result requires immediate clinical review.',
    });

    expect(email.html).toContain('Contact an Administrator');
    expect(`${email.subject} ${email.html} ${email.text}`).not.toMatch(
      UNCONFIRMED,
    );
    expect(email.html).not.toMatch(/infiltrate|detected|positive/i);
  });
});

describe('buildEventEmail: the details box keeps its side padding on every row', () => {
  // The right-hand value of every row after the first used to touch the box's right edge, because the padding shorthand
  // `0 0 14px 16px` means top 0, RIGHT 0, bottom 14px, left 16px. Read the padding back the way a mail client does.
  const sides = (shorthand: string) => {
    // CSS shorthand: 1 value = all sides; 2 or 3 values = [vertical, horizontal, ...]; 4 values = top right bottom left.
    const parts = shorthand.trim().split(/\s+/);
    return {
      right: parts.length === 1 ? parts[0] : parts[1],
      left:
        parts.length === 4
          ? parts[3]
          : parts.length === 1
            ? parts[0]
            : parts[1],
    };
  };
  /** The cells of the label/value box (the one with rounded corners of 12px): their padding, and whether it is a value. */
  const detailCells = (html: string) => {
    const box = /<table[^>]*border-radius:12px;">([\s\S]*?)<\/table>/.exec(
      html,
    );
    if (!box) throw new Error('the details box was not found in the email');
    return [...box[1].matchAll(/<td style="([^"]*)">/g)].map((cell) => ({
      padding: /(?:^|;)padding:([^;]+)/.exec(cell[1])?.[1] ?? '',
      isValue: cell[1].includes('text-align:right'),
    }));
  };

  it('gives the label and the value cell of every row 16px on both sides, first row or not', () => {
    const email = buildEventEmail({
      name: 'Ana Reyes',
      employeeId: 'VMMC-26-0001',
      subtype: 'MANUAL_REMINDER',
      message: 'Reminder.',
      detectedAt: new Date('2026-07-02T02:00:00.000Z'),
      dueDate: '2026-06-30T00:00:00.000Z',
      appBaseUrl: 'https://vmmc.example.test',
    });
    const cells = detailCells(email.html);

    expect(cells).toHaveLength(6); // three rows, a label and a value each
    expect(cells.filter((cell) => cell.isValue)).toHaveLength(3);
    for (const cell of cells) {
      expect(sides(cell.padding)).toEqual({ right: '16px', left: '16px' });
    }
  });
});

describe('buildEventEmail: the birthday reminder', () => {
  // The deadline is the end of the birth month. This email used to say the clearance was due on the birthday itself, and
  // that no submission would make it "Non-Compliant", which it already was.
  it('gives the end of the month as the deadline', () => {
    const email = buildEventEmail({
      name: 'Ana Reyes',
      employeeId: 'VMMC-26-0001',
      subtype: 'BIRTHDAY_DUE',
      message: 'Your clearance is due by the end of this month.',
      detectedAt: new Date('2026-06-15T00:00:00.000Z'),
      dueDate: '2026-06-30',
      appBaseUrl: 'https://vmmc.example.test',
    });

    expect(email.subject).toBe(
      'Your VMMC clearance is due by the end of this month',
    );
    expect(email.html).toContain('Due This Month');
    expect(email.html).toContain('Jun 30, 2026');
    expect(email.html).toContain('https://vmmc.example.test/upload');
    expect(`${email.subject} ${email.html}`).not.toMatch(
      /due today|Today,|Non-Compliant/i,
    );
  });
});

describe('buildEventEmail: the reminders after the deadline', () => {
  const common = {
    name: 'Ana Reyes',
    employeeId: 'VMMC-26-0001',
    detectedAt: new Date('2026-07-08T00:00:00.000Z'),
    dueDate: '2026-06-30',
    appBaseUrl: 'https://vmmc.example.test',
  };

  it('the weekly one says overdue, shows the deadline that was missed and sends the person to Upload', () => {
    const email = buildEventEmail({
      ...common,
      subtype: 'OVERDUE_REMINDER',
      message: 'Reminder: your annual clearance is overdue.',
    });

    expect(email.subject).toBe('Reminder: your VMMC clearance is overdue');
    expect(email.html).toContain('Your annual clearance is overdue');
    expect(email.html).toContain('Jun 30, 2026');
    expect(email.html).toContain('https://vmmc.example.test/upload');
    expect(email.html).not.toMatch(/still pending/i);
  });

  it('the three-month one counts from the birthday and claims no 90 days past the deadline', () => {
    const email = buildEventEmail({
      ...common,
      subtype: 'THREE_MONTH_HR_NOTICE',
      message:
        'Your clearance is still not approved 3 months after your birthday.',
      detectedAt: new Date('2026-09-13T00:00:00.000Z'),
    });

    expect(email.subject).toBe('Action required: clearance still not approved');
    expect(email.html).toContain('3 Months After Birthday');
    expect(email.html).toContain('Your clearance is still not approved');
    expect(`${email.subject} ${email.html}`).not.toMatch(
      /90\+ Days Overdue|non-compliant for 3 months/i,
    );
  });
});
