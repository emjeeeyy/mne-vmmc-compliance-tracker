import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EscalationsService } from '../escalations/escalations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { EmailChannel } from './channels/email.channel';
import { SmsChannel } from './channels/sms.channel';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { smsText } from './sms-texts';

function serviceWith(result: { data: unknown; error: unknown }) {
  const { client } = createSupabaseClientMock([result]);
  const supabase = {
    getClient: jest.fn(() => client),
  } as unknown as SupabaseService;
  const service = new NotificationDispatcherService(
    supabase,
    {} as SmsChannel,
    {} as EmailChannel,
    {} as EscalationsService,
    {} as ConfigService,
  );
  return { service, client };
}

describe('NotificationDispatcherService', () => {
  it('returns read state for the caller’s in-app notifications', async () => {
    const readAt = '2026-11-24T09:00:00.000Z';
    const { service } = serviceWith({
      data: [
        {
          id: 'notification-1',
          status: 'SENT',
          sent_at: '2026-11-24T08:00:00.000Z',
          created_at: '2026-11-24T08:00:00.000Z',
          read_at: readAt,
          events: {
            event_type: 'WARNING',
            event_subtype: 'FIRST_REMINDER',
            severity: 1,
            message: 'A reminder',
          },
        },
      ],
      error: null,
    });

    const [notification] = await service.listMine('employee-1');

    expect(notification.readAt).toBe(readAt);
    expect(notification.eventSubtype).toBe('FIRST_REMINDER');
  });

  it('marks only unread in-app notifications belonging to the caller', async () => {
    const { service, client } = serviceWith({
      data: [{ id: 'notification-1' }],
      error: null,
    });

    const result = await service.markMineRead('employee-1');

    expect(result.markedRead).toBe(1);
    const chain = (client.from as jest.Mock).mock.results[0].value as {
      update: jest.Mock;
      eq: jest.Mock;
      is: jest.Mock;
      select: jest.Mock;
    };
    expect(chain.update).toHaveBeenCalledWith({ read_at: expect.any(String) });
    expect(chain.eq).toHaveBeenNthCalledWith(1, 'employee_id', 'employee-1');
    expect(chain.eq).toHaveBeenNthCalledWith(2, 'channel', 'IN_APP');
    expect(chain.is).toHaveBeenCalledWith('read_at', null);
    expect(chain.select).toHaveBeenCalledWith('id');
  });

  it('surfaces database errors when marking notifications read fails', async () => {
    const error = new Error('database unavailable');
    const { service } = serviceWith({ data: null, error });

    await expect(service.markMineRead('employee-1')).rejects.toBe(error);
  });
});

/**
 * The escalation notice: when an Exception event opens an escalation, the unit head and every administrator are told
 * (paper pp.10 and 50). Real dispatcher and real escalation service over the in-memory database; only the senders are fakes.
 */
interface SendResult {
  status: string;
  providerRef: string | null;
  retryCount: number;
}

describe('NotificationDispatcherService: escalation notices', () => {
  const BREACH = {
    id: 'evt-breach',
    employee_id: 'emp-ana',
    compliance_record_id: 'rec-ana',
    event_type: 'EXCEPTION' as const,
    event_subtype: 'SLA_BREACH',
    severity: 2,
    message: 'Birth-month deadline passed with no approved clearance.',
    detected_at: '2026-07-01T00:00:00.000Z',
  };

  function world(options: { unitHeadId?: string | null } = {}) {
    const db = new InMemoryDatabase();
    const supabase = {
      getClient: () => db.client,
    } as unknown as SupabaseService;
    db.seed('departments', {
      id: 'dept-onc',
      name: 'Oncology',
      code: 'ONC',
      unit_head_id:
        options.unitHeadId === undefined ? 'emp-head' : options.unitHeadId,
    });
    db.seed('departments', {
      id: 'dept-hr',
      name: 'Human Resources',
      code: 'HR',
    });
    db.seed('sla_definitions', {
      id: 'sla-ape',
      name: 'APE',
      tracking_type: 'APE',
    });
    const person = (
      id: string,
      name: string,
      role: string,
      department: string,
      extra: Record<string, unknown> = {},
    ) =>
      db.seed('employees', {
        id,
        employee_id: `VMMC-${id}`,
        full_name: name,
        email: `${id}@example.test`,
        phone: '09171234567',
        role,
        department_id: department,
        birth_date: '1990-06-20',
        ...extra,
      });
    person('emp-ana', 'Ana Reyes', 'STAFF', 'dept-onc', {
      created_at: '2026-01-05T00:00:00.000Z',
    });
    person('emp-head', 'Dr. Santos', 'UNIT_HEAD', 'dept-onc', {
      created_at: '2026-01-02T00:00:00.000Z',
    });
    person('emp-admin', 'Dr. Lim', 'ADMIN', 'dept-hr', {
      created_at: '2026-01-01T00:00:00.000Z',
    });
    person('emp-admin-2', 'Ms. Tan', 'ADMIN', 'dept-hr', {
      created_at: '2026-01-04T00:00:00.000Z',
    });
    db.seed('compliance_records', {
      id: 'rec-ana',
      employee_id: 'emp-ana',
      sla_definition_id: 'sla-ape',
      cycle_year: 2026,
      birthday_date: '2026-06-20',
      window_open_date: '2026-06-06',
      due_date: '2026-06-30',
      status: 'OVERDUE',
    });
    db.seed('events', {
      id: BREACH.id,
      employee_id: BREACH.employee_id,
      compliance_record_id: BREACH.compliance_record_id,
      event_type: 'EXCEPTION',
      event_subtype: 'SLA_BREACH',
      severity: 2,
      message: BREACH.message,
    });

    const sms = {
      send: jest.fn<Promise<SendResult>, [string]>().mockResolvedValue({
        status: 'SENT',
        providerRef: 'sms-1',
        retryCount: 0,
      }),
    };
    const email = {
      send: jest.fn<Promise<SendResult>, [string]>().mockResolvedValue({
        status: 'SENT',
        providerRef: 'mail-1',
        retryCount: 0,
      }),
    };
    const config = {
      get: jest.fn().mockReturnValue('https://vmmc.example.test'),
    };
    const service = new NotificationDispatcherService(
      supabase,
      sms as never,
      email as never,
      new EscalationsService(supabase),
      config as never,
    );

    const notices = () =>
      db.all('events').filter((e) => e.event_subtype === 'ESCALATION_NOTICE');
    const noticeFor = (id: string) =>
      notices().find((e) => e.employee_id === id);
    const notificationsFor = (id: string) =>
      db.all('notifications').filter((n) => n.employee_id === id);
    const emailTo = (address: string) =>
      email.send.mock.calls.find((call) => call[0] === address) as unknown as
        [string, string, string, string] | undefined;
    return {
      db,
      service,
      sms,
      email,
      notices,
      noticeFor,
      notificationsFor,
      emailTo,
    };
  }

  let errorLog: jest.SpyInstance;
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('tells the unit head and every administrator, in the app and by email, and nobody by text message', async () => {
    const w = world();

    await w.service.handleEvent(BREACH);

    expect(w.notices().map((e) => e.employee_id)).toEqual([
      'emp-head',
      'emp-admin',
      'emp-admin-2',
    ]);
    for (const id of ['emp-head', 'emp-admin', 'emp-admin-2']) {
      expect(
        w
          .notificationsFor(id)
          .map((n) => [n.channel, n.status])
          .sort(),
      ).toEqual([
        ['EMAIL', 'SENT'],
        ['IN_APP', 'SENT'],
      ]);
    }
    // The overdue person's own three notices are unchanged: in-app, text and email.
    expect(
      w
        .notificationsFor('emp-ana')
        .map((n) => n.channel)
        .sort(),
    ).toEqual(['EMAIL', 'IN_APP', 'SMS']);
    expect(w.sms.send).toHaveBeenCalledTimes(1);
    expect(w.sms.send.mock.calls[0][0]).toBe('09171234567'); // Ana's only
    expect(errorLog).not.toHaveBeenCalled();
  });

  it('writes each notice as its own Exception event for the person told, with the escalation recorded in its payload', async () => {
    const w = world();

    await w.service.handleEvent(BREACH);

    const escalation = w.db.all('escalations')[0];
    expect(w.noticeFor('emp-head')).toMatchObject({
      event_type: 'EXCEPTION',
      severity: 2,
      compliance_record_id: null,
      payload: {
        sourceId: escalation.id,
        subjectId: 'emp-ana',
        escalationEventId: 'evt-breach',
      },
    });
  });

  it('words the notice for where each person acts, and names the person and the deadline', async () => {
    const w = world();

    await w.service.handleEvent(BREACH);

    expect(w.noticeFor('emp-head')!.message).toBe(
      'Escalation opened for Ana Reyes (VMMC-emp-ana, Oncology). The clearance deadline of Jun 30, 2026 has passed with no approved clearance. Please acknowledge it on your dashboard.',
    );
    expect(w.noticeFor('emp-admin')!.message).toBe(
      'Escalation opened for Ana Reyes (VMMC-emp-ana, Oncology). The clearance deadline of Jun 30, 2026 has passed with no approved clearance. Open Escalations in Notifications to follow it up.',
    );
  });

  it('sends the head to the dashboard and the administrators to Notifications, naming the person in the subject', async () => {
    const w = world();

    await w.service.handleEvent(BREACH);

    const [, headSubject, , headHtml] = w.emailTo('emp-head@example.test')!;
    expect(headSubject).toBe('VMMC escalation: Ana Reyes needs follow-up');
    expect(headHtml).toContain('https://vmmc.example.test/dashboard');
    const [, , , adminHtml] = w.emailTo('emp-admin@example.test')!;
    expect(adminHtml).toContain('https://vmmc.example.test/notifications');
  });

  it('puts the notice in the bell of the person told, and not in the overdue person’s', async () => {
    const w = world();

    await w.service.handleEvent(BREACH);

    const head = await w.service.listMine('emp-head');
    expect(head).toHaveLength(1);
    expect(head[0]).toMatchObject({
      eventType: 'EXCEPTION',
      eventSubtype: 'ESCALATION_NOTICE',
    });
    expect(head[0].message).toContain('Ana Reyes');
    const ana = await w.service.listMine('emp-ana');
    expect(
      (ana as { eventSubtype: string }[]).map((n) => n.eventSubtype),
    ).toEqual(['SLA_BREACH']);
  });

  it('tells no one a second time when the same event is handled again', async () => {
    const w = world();

    await w.service.handleEvent(BREACH);
    const emailsAfterFirst = w.email.send.mock.calls.length;
    await w.service.handleEvent(BREACH);

    expect(w.notices()).toHaveLength(3);
    expect(w.db.all('escalations')).toHaveLength(1);
    expect(w.notificationsFor('emp-head')).toHaveLength(2);
    // Only the overdue person's own notices repeat on a repeat call (that has always been the caller's job to prevent).
    expect(w.email.send.mock.calls.length - emailsAfterFirst).toBe(1);
  });

  it('carries no clinical detail: a clinical alert is named as an alert only', async () => {
    const w = world();
    w.db.seed('events', {
      id: 'evt-clinical',
      employee_id: 'emp-ana',
      compliance_record_id: 'rec-ana',
      event_type: 'EXCEPTION',
      event_subtype: 'CLINICAL_ALERT',
      severity: 2,
      message:
        'Approved result is positive — restricted pending clinical review.',
    });

    await w.service.handleEvent({
      ...BREACH,
      id: 'evt-clinical',
      event_subtype: 'CLINICAL_ALERT',
      message:
        'Approved result is positive — restricted pending clinical review.',
    });

    const message = String(w.noticeFor('emp-head')!.message);
    expect(message).toContain('A clinical alert is open and needs follow-up.');
    expect(message).not.toMatch(/positive|result|x-ray|genexpert/i);
    const [, , plain, html] = w.emailTo('emp-head@example.test')!;
    expect(`${plain} ${html}`).not.toMatch(/positive|restricted/i);
  });

  it('tells the administrators when the department has no unit head', async () => {
    const w = world({ unitHeadId: null });

    await w.service.handleEvent(BREACH);

    expect(w.notices().map((e) => e.employee_id)).toEqual([
      'emp-admin',
      'emp-admin-2',
    ]);
  });

  it('does not let an email that fails for one person stop the others, or break the scan', async () => {
    const w = world();
    w.email.send.mockImplementation((to: string) =>
      to === 'emp-head@example.test'
        ? Promise.reject(new Error('mail server down'))
        : Promise.resolve({ status: 'SENT', providerRef: 'm', retryCount: 0 }),
    );

    await expect(w.service.handleEvent(BREACH)).resolves.toBeUndefined();

    expect(
      w
        .notificationsFor('emp-admin')
        .map((n) => n.channel)
        .sort(),
    ).toEqual(['EMAIL', 'IN_APP']);
    expect(
      w
        .notificationsFor('emp-admin-2')
        .map((n) => n.channel)
        .sort(),
    ).toEqual(['EMAIL', 'IN_APP']);
    expect(w.notificationsFor('emp-head').map((n) => n.channel)).toEqual([
      'IN_APP',
    ]); // the bell notice was written before the email failed
    expect(errorLog).toHaveBeenCalledTimes(1);
  });

  it('records a failed email, not a silent gap, for a person with no email address', async () => {
    const w = world();
    w.db.rows('employees').find((e) => e.id === 'emp-head')!.email = null;

    await w.service.handleEvent(BREACH);

    expect(
      w
        .notificationsFor('emp-head')
        .map((n) => [n.channel, n.status, n.recipient])
        .sort(),
    ).toEqual([
      ['EMAIL', 'FAILED', 'unknown'],
      ['IN_APP', 'SENT', 'VMMC-emp-head'],
    ]);
  });

  it('records a skipped text, not a failed one, for a person with no mobile number, and says why', async () => {
    const w = world();
    w.db.rows('employees').find((e) => e.id === 'emp-ana')!.phone = null;

    await w.service.handleEvent(BREACH);

    expect(
      w
        .notificationsFor('emp-ana')
        .map((n) => [n.channel, n.status, n.recipient])
        .sort(),
    ).toEqual([
      ['EMAIL', 'SENT', 'emp-ana@example.test'],
      ['IN_APP', 'SENT', 'VMMC-emp-ana'],
      ['SMS', 'SKIPPED', 'no number on file'],
    ]);
    expect(w.sms.send).not.toHaveBeenCalled(); // nothing was attempted
    expect(errorLog).not.toHaveBeenCalled(); // and it is not an error
  });

  it('opens no escalation and tells no one for a Warning or Informational event', async () => {
    const w = world();
    w.db.seed('events', {
      id: 'evt-weekly',
      employee_id: 'emp-ana',
      compliance_record_id: 'rec-ana',
      event_type: 'WARNING',
      event_subtype: 'WEEKLY_REMINDER',
      severity: 1,
      message: 'x',
    });

    await w.service.handleEvent({
      ...BREACH,
      id: 'evt-weekly',
      event_type: 'WARNING',
      event_subtype: 'WEEKLY_REMINDER',
      severity: 1,
    });

    expect(w.db.all('escalations')).toHaveLength(0);
    expect(w.notices()).toHaveLength(0);
  });
});

describe('countMineUnread: the number on the bell', () => {
  function world() {
    const db = new InMemoryDatabase();
    const add = (employee_id: string, channel: string, read_at: string | null) =>
      db.seed('notifications', { employee_id, channel, read_at, status: 'SENT' });
    add('me', 'IN_APP', null);
    add('me', 'IN_APP', null);
    add('me', 'IN_APP', '2026-12-01T00:00:00.000Z');
    add('me', 'EMAIL', null);
    add('someone-else', 'IN_APP', null);
    return db;
  }
  const serviceOver = (client: unknown) =>
    new NotificationDispatcherService(
      { getClient: () => client } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

  it('counts only the caller’s unread in-app notices, and hands back a number and nothing else', async () => {
    expect(await serviceOver(world().client).countMineUnread('me')).toEqual({ unread: 2 });
    expect(await serviceOver(world().client).countMineUnread('nobody')).toEqual({ unread: 0 });
  });

  it('fails rather than saying "nothing unread" when the notices cannot be read', async () => {
    const broken: Record<string, unknown> = {};
    Object.assign(broken, {
      select: () => broken,
      eq: () => broken,
      is: () => broken,
      limit: () => broken,
      then: (resolve: (value: unknown) => void) => resolve({ data: null, error: new Error('notifications unreachable') }),
    });
    await expect(serviceOver({ from: () => broken }).countMineUnread('me')).rejects.toThrow('notifications unreachable');
  });
});

describe('NotificationDispatcherService: a text carries no health details', () => {
  function world() {
    const db = new InMemoryDatabase();
    db.seed('employees', {
      id: 'emp-ana',
      employee_id: 'VMMC-ana',
      full_name: 'Ana Reyes',
      email: 'ana@example.test',
      phone: '09171234567',
    });
    const sent = { status: 'SENT', providerRef: null, retryCount: 0 };
    const sms = { send: jest.fn().mockResolvedValue(sent) };
    const email = { send: jest.fn().mockResolvedValue(sent) };
    const service = new NotificationDispatcherService(
      { getClient: () => db.client } as never,
      sms as never,
      email as never,
      { createForEvent: jest.fn().mockResolvedValue(null) } as never,
      { get: () => 'https://vmmc.example.test' } as never,
    );
    const dispatch = (event_subtype: string, message: string) =>
      service.handleEvent({
        id: 'evt-1',
        employee_id: 'emp-ana',
        compliance_record_id: null,
        event_type: 'WARNING',
        event_subtype,
        severity: 1,
        message,
        detected_at: '2026-12-09T00:00:00.000Z',
      });
    const texted = () => (sms.send.mock.calls[0] as [string, string])[1];
    const emailed = () => (email.send.mock.calls[0] as string[])[2];
    return { dispatch, texted, emailed };
  }

  it.each([
    [
      'DOCUMENT_REJECTED',
      'Your submitted document was not approved: the film shows a shadow',
      'the film shows a shadow',
    ],
    [
      'PEP_FOLLOWUP_MISSED',
      'Post-exposure prophylaxis follow-up for "Needlestick" (exposed 2026-11-02) is overdue.',
      'Needlestick',
    ],
    [
      'IMMUNIZATION_OVERDUE',
      'Next Hepatitis B dose (after dose 2, administered 2026-05-01) is overdue.',
      'Hepatitis B',
    ],
  ])('%s: the email keeps the detail and the text does not', async (subtype, message, detail) => {
    const w = world();

    await w.dispatch(subtype, message);

    expect(w.emailed()).toContain(detail);
    expect(w.texted()).toBe(smsText(subtype));
    expect(w.texted()).not.toContain(detail);
  });

  it.each([
    ['BIRTHDAY_DUE', 'due by the end of this month'],
    ['THREE_MONTH_HR_NOTICE', '3 months after your birthday'],
    ['OVERDUE_REMINDER', 'your annual clearance is overdue'],
  ])('%s: the email says "%s"', async (subtype, words) => {
    const w = world();

    await w.dispatch(subtype, 'The note kept for the record.');

    expect(w.emailed()).toContain(words);
    expect(w.emailed()).not.toContain('past your deadline');
  });

  it('does not text the reminder wording that tells of an abnormal result', async () => {
    const w = world();

    await w.dispatch('CLINICAL_ALERT', 'Approved result is positive.');

    expect(w.texted()).toBe(smsText('CLINICAL_ALERT'));
    expect(w.texted()).not.toMatch(/result|clinical|positive/i);
  });

  it('never texts the notice itself, even for a kind of notice it has not met', async () => {
    const w = world();

    await w.dispatch('SOMETHING_NEW', 'A private detail about Ana.');

    expect(w.texted()).toBe('You have a new notice. Please open the VMMC app.');
  });
});

describe('NotificationDispatcherService: where an email button leads', () => {
  const LIVE = 'https://live.example.test';

  async function emailSentWith(settings: Record<string, string>) {
    const db = new InMemoryDatabase();
    db.seed('employees', {
      id: 'emp-ana',
      employee_id: 'VMMC-ana',
      full_name: 'Ana Reyes',
      email: 'ana@example.test',
    });
    const sent = { status: 'SENT', providerRef: null, retryCount: 0 };
    const email = { send: jest.fn().mockResolvedValue(sent) };
    const service = new NotificationDispatcherService(
      { getClient: () => db.client } as never,
      { send: jest.fn().mockResolvedValue(sent) } as never,
      email as never,
      { createForEvent: jest.fn().mockResolvedValue(null) } as never,
      { get: (name: string) => settings[name] } as never,
    );
    await service.handleEvent({
      id: 'evt-1',
      employee_id: 'emp-ana',
      compliance_record_id: null,
      event_type: 'WARNING',
      event_subtype: 'DOCUMENT_REJECTED',
      severity: 1,
      message: 'Your submitted document was not approved.',
      detected_at: '2026-12-09T00:00:00.000Z',
    });
    const [, , text, html] = email.send.mock.calls[0] as string[];
    return { text, html };
  }

  it.each<[string, Record<string, string>, string]>([
    ['APP_URL wins over CORS_ORIGIN', { APP_URL: LIVE, CORS_ORIGIN: 'http://localhost:3000' }, LIVE],
    ['without APP_URL, CORS_ORIGIN is used', { CORS_ORIGIN: LIVE }, LIVE],
    ['a blank APP_URL counts as not set', { APP_URL: '  ', CORS_ORIGIN: LIVE }, LIVE],
    ['a line break pasted into the setting is dropped', { CORS_ORIGIN: `${LIVE}\n` }, LIVE],
    ['spaces and slashes on the end are dropped', { APP_URL: ` ${LIVE}// \r\n` }, LIVE],
    ['with nothing set, the local website', {}, 'http://localhost:3000'],
  ])('%s', async (_case, settings, address) => {
    const { text, html } = await emailSentWith(settings);

    expect(html).toContain(`href="${address}/upload"`);
    expect(text).toContain(`Open VMMC Surveillance: ${address}/upload`);
  });
});
