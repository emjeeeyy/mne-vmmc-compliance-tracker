import {
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import type { AuditService } from './audit/audit.service';
import { EmployeeContext } from './auth/types/role';
import { todayInManila } from './common/manila-date';
import { EscalationsService } from './escalations/escalations.service';
import { ComplianceRecordService } from './compliance/compliance-record.service';
import { SlaSettingsService } from './compliance/sla-settings.service';
import { DashboardService } from './dashboard/dashboard.service';
import type { StaffOverview } from './dashboard/types';
import { DocumentsService } from './documents/documents.service';
import { ClinicalCaseService } from './monitoring/clinical-case.service';
import { EventClassifierService } from './monitoring/event-classifier.service';
import { NotificationDispatcherService } from './notifications/notification-dispatcher.service';
import { RegistryService } from './registry/registry.service';
import { SignaturesService } from './signatures/signatures.service';
import { ConfigService } from '@nestjs/config';
import { SupabaseService } from './supabase/supabase.service';
import { ImportsService } from './imports/imports.service';
import { ImmunizationsService } from './tracking/immunizations.service';
import { InMemoryDatabase } from './test-utils/in-memory-supabase';

/**
 * THE GOLDEN PATH (Phase 1 item 6): a staff member uploads their yearly exam, the TB DOTS administrator approves it, the
 * staff member is cleared, and the clearance certificate can be issued. Nothing else in the system matters if this breaks.
 *
 * It runs the REAL services the app uses, in the order the app calls them, over a stateful in-memory database
 * (src/test-utils/in-memory-supabase.ts), so every step reads what the step before really wrote:
 *   nightly scan  ->  upload (DocumentsService)  ->  review queue  ->  approve (DocumentsService.review, which runs the
 *   EventClassifierService and the NotificationDispatcherService)  ->  the staff member's own screens (getDossier,
 *   listMine, in-app notifications)  ->  the admin registry  ->  the certificate (RegistryService).
 *
 * Why not a Playwright run against the live database like e2e/: a person can only be cleared ONCE per year. The `events`
 * table is append-only (a database trigger refuses updates and deletes) and the one-shot CLEARANCE_RECORDED event is unique
 * per record, so a test account could never be put back to "not cleared", and a new person every run would pile up in the
 * real tables for good. This test has no such limit and runs on every `npm test`.
 *
 * What it does NOT cover: HTTP and sign-in (guards, the file-upload interceptor), the screens, and whether the real database
 * accepts every query (the in-memory one only knows the columns and rules written in it). That is the manual run on
 * localhost listed in docs/HANDOFF.md.
 */

// 10 June 2026, 08:00 in Manila. Ana's window opened on 6 June and her deadline is 30 June, so she is mid-window.
const NOW = new Date('2026-06-10T00:00:00.000Z');
const CYCLE_YEAR = 2026;

const ana: EmployeeContext = {
  id: 'emp-ana',
  authUserId: 'auth-ana',
  employeeId: 'VMMC-26-0001',
  fullName: 'Ana Reyes',
  jobTitle: 'Staff Nurse',
  email: 'ana@example.test',
  role: 'STAFF',
  departmentId: 'dept-pul',
  birthDate: '1990-06-20',
  twoFactorEnabled: true,
};
const ben: EmployeeContext = {
  id: 'emp-ben',
  authUserId: 'auth-ben',
  employeeId: 'VMMC-26-0002',
  fullName: 'Ben Cruz',
  jobTitle: 'Respiratory Therapist',
  email: 'ben@example.test',
  role: 'STAFF',
  departmentId: 'dept-pul',
  birthDate: '1985-11-05',
  twoFactorEnabled: true,
};
const head: EmployeeContext = {
  id: 'emp-head',
  authUserId: 'auth-head',
  employeeId: 'VMMC-26-0100',
  fullName: 'Dr. Santos',
  jobTitle: 'Pulmonary Unit Head',
  email: 'santos@example.test',
  role: 'UNIT_HEAD',
  departmentId: 'dept-pul',
  birthDate: '1980-09-09',
  twoFactorEnabled: true,
};
const admin: EmployeeContext = {
  id: 'emp-admin',
  authUserId: 'auth-admin',
  employeeId: 'VMMC-26-0900',
  fullName: 'Dr. Lim',
  jobTitle: 'TB DOTS Physician',
  email: 'lim@example.test',
  role: 'ADMIN',
  departmentId: 'dept-hr',
  birthDate: '1975-03-02',
  twoFactorEnabled: true,
};

const PDF = Buffer.from('%PDF-1.4\n% an exam report\n');
const PNG_SIGNATURE = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64')}`;

// Why a certificate is refused: nobody is cleared yet, or someone is cleared but a clinical alert is open.
const NOT_CLEARED = /once the annual physical exam has been approved/;
const CLINICAL_HOLD = /while a clinical alert is open/;

const exam = (buffer = PDF) =>
  ({
    buffer,
    size: buffer.length,
    originalname: 'ape.pdf',
    mimetype: 'application/pdf',
  }) as Express.Multer.File;

/** Real services, one database. Only the outside world is replaced: the text and email senders. `withUnitHead` gives the
 * Pulmonary department a unit head; without one, an escalation goes to the administrator. */
function buildWorld(
  options: { lateHires?: EmployeeContext[]; withUnitHead?: boolean } = {},
) {
  const db = new InMemoryDatabase();
  const supabase = { getClient: () => db.client } as unknown as SupabaseService;

  db.seed('departments', {
    id: 'dept-pul',
    name: 'Pulmonary Medicine',
    code: 'PUL',
    ...(options.withUnitHead ? { unit_head_id: head.id } : {}),
  });
  db.seed('departments', {
    id: 'dept-hr',
    name: 'Human Resources',
    code: 'HR',
  });
  db.seed('sla_definitions', {
    id: 'sla-ape',
    name: 'Annual Physical Exam',
    tracking_type: 'APE',
  });
  const hire = (person: EmployeeContext) =>
    db.seed('employees', {
      id: person.id,
      employee_id: person.employeeId,
      full_name: person.fullName,
      job_title: person.jobTitle,
      email: person.email,
      phone: '09171234567',
      role: person.role,
      department_id: person.departmentId,
      birth_date: person.birthDate,
    });
  const late = options.lateHires ?? [];
  const everyone = options.withUnitHead
    ? [ana, ben, head, admin]
    : [ana, ben, admin];
  for (const person of everyone) if (!late.includes(person)) hire(person);

  const sms = {
    send: jest.fn().mockResolvedValue({
      status: 'SENT',
      providerRef: 'sms-1',
      retryCount: 0,
    }),
  };
  const email = {
    send: jest
      .fn<
        Promise<{ status: string; providerRef: string; retryCount: number }>,
        [string]
      >()
      .mockResolvedValue({
        status: 'SENT',
        providerRef: 'mail-1',
        retryCount: 0,
      }),
  };
  const escalations = new EscalationsService(supabase);
  const config = { get: jest.fn().mockReturnValue(undefined) };

  const compliance = new ComplianceRecordService(supabase);
  const signatures = new SignaturesService(supabase);
  const dispatcher = new NotificationDispatcherService(
    supabase,
    sms as never,
    email as never,
    escalations,
    config as never,
  );
  const classifier = new EventClassifierService(
    supabase,
    dispatcher,
    new SlaSettingsService(supabase),
  );
  const immunizations = new ImmunizationsService(supabase);
  const documents = new DocumentsService(
    supabase,
    compliance,
    signatures,
    classifier,
    immunizations,
  );
  const registry = new RegistryService(supabase, compliance);
  const dashboard = new DashboardService(
    supabase,
    new SlaSettingsService(supabase),
  );
  // The audit writer is a stand-in so the entry the closing makes can be read back.
  const auditLog = jest.fn().mockResolvedValue(undefined);
  const clinicalCases = new ClinicalCaseService(
    supabase,
    classifier,
    escalations,
    { log: auditLog } as unknown as AuditService,
  );

  const recordOf = (person: EmployeeContext) =>
    db
      .all('compliance_records')
      .find((r) => r.employee_id === person.id && r.cycle_year === CYCLE_YEAR)!;
  const eventsOf = (person: EmployeeContext) =>
    db.all('events').filter((e) => e.employee_id === person.id);

  /** What the midnight scan does: make sure everyone has this year's record, then judge each record against today. */
  async function nightlyScan(today = new Date()) {
    await compliance.ensureCurrentCycleRecords(todayInManila(today), {
      force: true,
    });
    for (const record of db.all('compliance_records')) {
      await classifier.classify(record as never, today);
    }
  }

  return {
    db,
    sms,
    email,
    escalations,
    compliance,
    signatures,
    dispatcher,
    classifier,
    immunizations,
    documents,
    registry,
    dashboard,
    clinicalCases,
    auditLog,
    hire,
    recordOf,
    eventsOf,
    nightlyScan,
  };
}

type World = ReturnType<typeof buildWorld>;

const approveWith = async (
  w: World,
  documentId: string,
  results: {
    cxrResult?: 'CLEARED' | 'INFILTRATE';
    genexpertResult?: 'NOT_DETECTED' | 'DETECTED';
  },
) => {
  const signature =
    (await w.signatures.getActive(admin)) ??
    (await w.signatures.upload(admin, PNG_SIGNATURE));
  return w.documents.review(admin, documentId, {
    action: 'approve',
    signatureId: signature.id,
    ...results,
  });
};

let errorLog: jest.SpyInstance;

beforeEach(() => {
  // Only the clock is frozen: promises and everything else run normally.
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      'nextTick',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'hrtime',
      'performance',
    ],
  });
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  errorLog = jest
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => undefined);
});

afterEach(() => {
  // A step that fails quietly (a logged error and a carry-on) would otherwise pass unnoticed.
  expect(errorLog).not.toHaveBeenCalled();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('Golden path: upload -> approve -> cleared -> certificate', () => {
  it('a staff member uploads their exam, the administrator approves it, they are cleared, and the certificate is issued', async () => {
    const w = buildWorld();

    // ---- Before: the window is open and nothing has been sent in. ------------------------------------------------------
    await w.nightlyScan();
    expect(w.recordOf(ana)).toMatchObject({
      status: 'NON_COMPLIANT',
      clinical_status: 'PENDING',
      birthday_date: '2026-06-20',
      window_open_date: '2026-06-06',
      due_date: '2026-06-30',
    });
    expect(w.recordOf(admin)).toBeUndefined(); // administrators are not screened, so they get no record
    expect(w.eventsOf(ana).map((e) => e.event_subtype)).toEqual([
      'FIRST_REMINDER',
    ]);
    expect([
      w.sms.send.mock.calls.length,
      w.email.send.mock.calls.length,
    ]).toEqual([1, 1]); // the reminder went out by text and email

    const before = await w.compliance.getDossier(ana, ana.id);
    expect(before).toMatchObject({
      status: 'NON_COMPLIANT',
      dueDate: '2026-06-30',
      cxrResult: 'NOT_APPLICABLE',
      examDate: null,
    });
    await expect(w.registry.getClearanceCertificate(ana.id)).rejects.toThrow(
      NOT_CLEARED,
    ); // no clearance, no certificate

    // ---- Staff: uploads the exam. -------------------------------------------------------------------------------------
    const uploaded = await w.documents.upload(
      ana,
      exam(),
      {
        category: 'APE',
        examDate: '2026-06-09',
        title: 'Annual physical exam 2026',
      },
      'upload-key-1',
    );
    expect(uploaded).toMatchObject({
      docType: 'APE',
      reviewStatus: 'PENDING',
      examDate: '2026-06-09',
      fileType: 'application/pdf',
      title: 'Annual physical exam 2026',
    });

    const [stored] = w.db.all('documents');
    expect(stored).toMatchObject({
      employee_id: ana.id,
      compliance_record_id: w.recordOf(ana).id,
      review_status: 'PENDING',
    });
    expect(w.db.hasObject('documents', stored.storage_path as string)).toBe(
      true,
    );

    // A second tap on the same upload (the same key) must not create a second document or a second file.
    const again = await w.documents.upload(
      ana,
      exam(),
      { category: 'APE', examDate: '2026-06-09' },
      'upload-key-1',
    );
    expect(again.id).toBe(uploaded.id);
    expect(w.db.all('documents')).toHaveLength(1);
    expect(w.db.objectPaths('documents')).toHaveLength(1);

    // Uploading alone clears nobody.
    expect(await w.compliance.getDossier(ana, ana.id)).toMatchObject({
      status: 'NON_COMPLIANT',
    });
    expect(await w.documents.listMine(ana)).toMatchObject([
      { id: uploaded.id, reviewStatus: 'PENDING', reviewedBy: null },
    ]);

    // ---- Admin: sees it in the review queue, and only an administrator can approve. ------------------------------------
    const queue = await w.documents.getReviewQueue(admin);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      id: uploaded.id,
      docType: 'APE',
      examDate: '2026-06-09',
      dueDate: '2026-06-30',
      employee: {
        employeeId: 'VMMC-26-0001',
        fullName: 'Ana Reyes',
        department: 'Pulmonary Medicine',
      },
    });
    await expect(
      w.documents.review(ana, uploaded.id, {
        action: 'approve',
        signatureId: 'x',
        cxrResult: 'CLEARED',
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(w.db.all('documents')[0].review_status).toBe('PENDING');

    // ---- Admin: approves it with their signature, recording the X-ray and GeneXpert readings. ---------------------------
    const sentBeforeApproval = [
      w.sms.send.mock.calls.length,
      w.email.send.mock.calls.length,
    ];
    await expect(
      approveWith(w, uploaded.id, {
        cxrResult: 'CLEARED',
        genexpertResult: 'NOT_DETECTED',
      }),
    ).resolves.toEqual({ message: 'Document approved.' });
    await expect(
      approveWith(w, uploaded.id, { cxrResult: 'CLEARED' }),
    ).rejects.toThrow(BadRequestException); // a second click changes nothing

    expect(w.db.all('documents')[0]).toMatchObject({
      review_status: 'APPROVED',
      reviewed_by: admin.id,
      cxr_result: 'CLEARED',
      genexpert_result: 'NOT_DETECTED',
    });
    expect(w.db.all('documents')[0].signature_id).toBe(
      w.db.all('digital_signatures')[0].id,
    );
    expect(await w.documents.getReviewQueue(admin)).toEqual([]); // nothing left to review

    // ---- Cleared: the record, the event, the notice. -------------------------------------------------------------------
    expect(w.recordOf(ana)).toMatchObject({
      status: 'COMPLIANT',
      clinical_status: 'COMPLIANT',
      approved_document_id: uploaded.id,
      cleared_at: NOW.toISOString(),
      lead_time_days: 20, // cleared 20 days before the 30 June deadline
    });
    expect(w.eventsOf(ana).map((e) => [e.event_type, e.event_subtype])).toEqual(
      [
        ['WARNING', 'FIRST_REMINDER'],
        ['INFORMATIONAL', 'CLEARANCE_RECORDED'],
      ],
    );
    // Clearance is an in-app notice only: nobody is texted or emailed for good news.
    expect([
      w.sms.send.mock.calls.length,
      w.email.send.mock.calls.length,
    ]).toEqual(sentBeforeApproval);
    const notices = await w.dispatcher.listMine(ana.id);
    expect(notices.map((n) => n.eventSubtype as string)).toContain(
      'CLEARANCE_RECORDED',
    );

    // Somebody else is untouched.
    expect(w.recordOf(ben)).toMatchObject({
      status: 'PENDING',
      approved_document_id: null,
    });

    // ---- What the staff member sees. ---------------------------------------------------------------------------------
    expect(await w.compliance.getDossier(ana, ana.id)).toMatchObject({
      status: 'COMPLIANT',
      clinicalStatus: 'COMPLIANT',
      cxrResult: 'CLEARED',
      genexpertResult: 'NOT_DETECTED',
      examDate: '2026-06-09',
      dueDate: '2026-06-30',
    });
    expect(await w.documents.listMine(ana)).toMatchObject([
      { id: uploaded.id, reviewStatus: 'APPROVED', reviewedBy: 'Dr. Lim' },
    ]);

    // ---- What the administrator sees in the registry. -----------------------------------------------------------------
    const registryRows = await w.registry.getApe();
    expect(
      registryRows.find((r) => r.employeeId === 'VMMC-26-0001'),
    ).toMatchObject({
      bucket: 'UP_TO_DATE',
      status: 'COMPLIANT',
      certificateAvailable: true,
      lastExamDate: '2026-06-09',
      nextDueDate: '2027-06-30',
    });
    expect(
      registryRows.find((r) => r.employeeId === 'VMMC-26-0002'),
    ).toMatchObject({ certificateAvailable: false });

    // ---- The certificate. --------------------------------------------------------------------------------------------
    const certificate = await w.registry.getClearanceCertificate(ana.id);
    expect(certificate).toMatchObject({
      employee: {
        fullName: 'Ana Reyes',
        employeeId: 'VMMC-26-0001',
        jobTitle: 'Staff Nurse',
        department: 'Pulmonary Medicine',
      },
      cxrResult: 'CLEARED',
      genexpertResult: 'NOT_DETECTED',
      examDate: '2026-06-09',
      issuedAt: NOW.toISOString(),
      validUntil: '2027-06-30',
      signatory: { fullName: 'Dr. Lim', jobTitle: 'TB DOTS Physician' },
    });
    expect(certificate.signatory.signatureUrl).toContain('signatures/');
    await expect(w.registry.getClearanceCertificate(ben.id)).rejects.toThrow(
      NOT_CLEARED,
    ); // only the cleared person gets one

    // ---- Later scans leave a cleared person alone. -------------------------------------------------------------------
    const eventsAfterClearance = w.eventsOf(ana).length;
    await w.nightlyScan(new Date('2026-07-15T00:00:00.000Z')); // well past the deadline
    expect(w.eventsOf(ana)).toHaveLength(eventsAfterClearance);
    expect(w.recordOf(ana).status).toBe('COMPLIANT');
  });

  it('a positive result is approved but does not clear the person, raises one alert, stops the reminders, and issues no certificate', async () => {
    const w = buildWorld();
    await w.nightlyScan();
    const uploaded = await w.documents.upload(
      ana,
      exam(),
      { category: 'APE', examDate: '2026-06-09' },
      'upload-key-2',
    );

    await approveWith(w, uploaded.id, {
      cxrResult: 'INFILTRATE',
      genexpertResult: 'NOT_DETECTED',
    });

    expect(w.recordOf(ana)).toMatchObject({
      status: 'NON_COMPLIANT',
      clinical_status: 'CRITICAL',
      approved_document_id: uploaded.id,
    });
    expect(w.eventsOf(ana).map((e) => e.event_subtype)).toEqual([
      'FIRST_REMINDER',
      'CLINICAL_ALERT',
    ]);
    // One escalation for the alert. This department has no unit head, so the administrator holds it.
    expect(w.db.all('escalations')).toMatchObject([
      { employee_id: ana.id, escalated_to_id: admin.id, status: 'OPEN' },
    ]);
    expect(await w.compliance.getDossier(ana, ana.id)).toMatchObject({
      status: 'NON_COMPLIANT',
      clinicalStatus: 'CRITICAL',
      cxrResult: 'INFILTRATE',
    });
    await expect(w.registry.getClearanceCertificate(ana.id)).rejects.toThrow(
      NOT_CLEARED,
    );
    expect(
      (await w.registry.getApe()).find((r) => r.employeeId === 'VMMC-26-0001'),
    ).toMatchObject({ bucket: 'OVERDUE', certificateAvailable: false });

    // Past her birthday and then past the deadline, the scan sends her no more "please submit" reminders and no breach:
    // she has submitted and is waiting for clinical review (Phase 1 item 2).
    const eventsNow = w.eventsOf(ana).length;
    await w.nightlyScan(new Date('2026-06-25T00:00:00.000Z'));
    await w.nightlyScan(new Date('2026-07-05T00:00:00.000Z'));
    expect(w.eventsOf(ana)).toHaveLength(eventsNow);
  });

  it('a rejected upload clears nobody and tells the staff member why; a corrected upload then clears them', async () => {
    const w = buildWorld();
    await w.nightlyScan();
    const first = await w.documents.upload(
      ana,
      exam(),
      { category: 'APE', examDate: '2026-06-08' },
      'upload-key-3',
    );

    await expect(
      w.documents.review(admin, first.id, { action: 'reject' }),
    ).rejects.toThrow(/reason is required/);
    await w.documents.review(admin, first.id, {
      action: 'reject',
      reason: 'The image is blurry; please scan it again.',
    });

    expect(w.db.all('documents')[0]).toMatchObject({
      review_status: 'REJECTED',
      rejection_reason: 'The image is blurry; please scan it again.',
      reviewed_by: admin.id,
    });
    expect(w.recordOf(ana)).toMatchObject({
      status: 'NON_COMPLIANT',
      approved_document_id: null,
    });
    expect(
      (await w.dispatcher.listMine(ana.id)).find(
        (n) => n.eventSubtype === 'DOCUMENT_REJECTED',
      )?.message,
    ).toContain('The image is blurry');
    expect(await w.documents.listMine(ana)).toMatchObject([
      {
        reviewStatus: 'REJECTED',
        rejectionReason: 'The image is blurry; please scan it again.',
        sendAgain: true,
      },
    ]);
    await expect(w.registry.getClearanceCertificate(ana.id)).rejects.toThrow(
      NOT_CLEARED,
    );

    // A fresh, clearer scan goes through the same path and clears her.
    const second = await w.documents.upload(
      ana,
      exam(),
      { category: 'APE', examDate: '2026-06-09' },
      'upload-key-4',
    );
    expect((await w.documents.getReviewQueue(admin)).map((d) => d.id)).toEqual([
      second.id,
    ]); // only the new one is waiting
    await approveWith(w, second.id, { cxrResult: 'CLEARED' });

    expect(w.recordOf(ana)).toMatchObject({
      status: 'COMPLIANT',
      approved_document_id: second.id,
    });
    const certificate = await w.registry.getClearanceCertificate(ana.id);
    expect(certificate).toMatchObject({
      examDate: '2026-06-09',
      cxrResult: 'CLEARED',
      genexpertResult: 'NOT_APPLICABLE',
      validUntil: '2027-06-30',
    });
    // Nothing is left to send again: the first rejection is history now that the clearer scan was approved.
    expect(
      (await w.documents.listMine(ana)).map((d) => d.sendAgain),
    ).toEqual([false, false]);
  });

  it('a Hep B titer: the person is told in the app when it is approved, with no text or email and no result in the notice', async () => {
    const w = buildWorld();
    const upload = await w.documents.upload(
      ana,
      exam(),
      { category: 'HEPB_TITER', examDate: '2026-06-08' },
      'titer-key-1',
    );
    const signature = await w.signatures.upload(admin, PNG_SIGNATURE);

    await w.documents.review(admin, upload.id, {
      action: 'approve',
      signatureId: signature.id,
      titerResult: 'REACTIVE',
    });

    const notice = (await w.dispatcher.listMine(ana.id)).find(
      (n) => n.eventSubtype === 'HEPB_TITER_APPROVED',
    );
    expect(notice).toMatchObject({
      eventType: 'INFORMATIONAL',
      message: 'Your Hep B titer was approved and is now on your record.',
    });
    expect(w.sms.send).not.toHaveBeenCalled();
    expect(w.email.send).not.toHaveBeenCalled();
    expect(w.eventsOf(ana)).toHaveLength(1);
    expect(w.eventsOf(ben)).toHaveLength(0); // nobody else is told
  });

  it('a Hep B titer read as non-reactive: the person gets one follow-up warning in the app, by text and by email, and nothing names the result', async () => {
    const w = buildWorld();
    const upload = await w.documents.upload(
      ana,
      exam(),
      { category: 'HEPB_TITER', examDate: '2026-06-08' },
      'titer-key-2',
    );
    const signature = await w.signatures.upload(admin, PNG_SIGNATURE);

    await w.documents.review(admin, upload.id, {
      action: 'approve',
      signatureId: signature.id,
      titerResult: 'NON_REACTIVE',
    });

    const notices = (await w.dispatcher.listMine(ana.id)).filter((n) =>
      String(n.eventSubtype).startsWith('HEPB_TITER'),
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      eventType: 'WARNING',
      eventSubtype: 'HEPB_TITER_FOLLOW_UP',
    });
    expect(notices[0].message).toContain('needs a follow-up');
    // Text and email both went out, to her own number and address, and neither names the result.
    expect(w.sms.send).toHaveBeenCalledTimes(1);
    expect(w.email.send).toHaveBeenCalledTimes(1);
    const [to, subject] = w.email.send.mock.calls[0] as unknown as string[];
    expect(to).toBe(ana.email);
    expect(subject).toBe('Your Hep B titer needs a follow-up');
    const everythingSent = JSON.stringify([
      w.sms.send.mock.calls,
      w.email.send.mock.calls,
      notices,
    ]);
    expect(everythingSent).not.toMatch(/reactive|immune/i);

    // A document can only be reviewed once, so there is no way to be told twice.
    await expect(
      w.documents.review(admin, upload.id, {
        action: 'approve',
        signatureId: signature.id,
        titerResult: 'NON_REACTIVE',
      }),
    ).rejects.toThrow(/already been reviewed/);
    expect(w.eventsOf(ana)).toHaveLength(1);
    expect(w.email.send).toHaveBeenCalledTimes(1);
    // A titer is not a compliance record: it leaves the annual clearance alone.
    expect(w.db.all('compliance_records')).toHaveLength(0);
  });

  it('an immunization certificate: the person uploads it, the administrator records the vaccine and dose, and it counts on her dashboard and the registry, with a notice in the app only', async () => {
    const w = buildWorld();
    const row = async () =>
      (
        (await w.dashboard.getOverview(ana)) as StaffOverview
      ).screeningProgress.items.find((i) => i.key === 'IMMUNIZATION')!;
    expect(await row()).toMatchObject({
      status: 'MISSING',
      detail: 'None on file',
    });

    const upload = await w.documents.upload(
      ana,
      exam(),
      {
        category: 'IMMUNIZATION',
        examDate: '2026-06-08',
        title: 'Flu vaccination card',
      },
      'imm-key-1',
    );
    // Handed in, not yet read: the row says so instead of "None on file".
    expect(await row()).toMatchObject({
      status: 'DUE',
      detail: 'Pending review',
    });
    expect(await w.documents.getReviewQueue(admin)).toMatchObject([
      {
        id: upload.id,
        docType: 'IMMUNIZATION',
        examDate: '2026-06-08',
        dueDate: null,
      },
    ]);
    expect(w.db.all('immunizations')).toHaveLength(0);

    const signature = await w.signatures.upload(admin, PNG_SIGNATURE);
    await w.documents.review(admin, upload.id, {
      action: 'approve',
      signatureId: signature.id,
      vaccineType: 'Influenza',
      dose: 1,
      administeredDate: '2026-06-08',
      nextDueDate: '2027-06-08',
      quarter: 'Q2',
    });

    // The dose is on file for her, remembering the certificate it came from.
    expect(w.db.all('immunizations')).toMatchObject([
      {
        employee_id: ana.id,
        document_id: upload.id,
        vaccine_type: 'Influenza',
        dose: 1,
        administered_date: '2026-06-08',
        next_due_date: '2027-06-08',
        quarter: 'Q2',
      },
    ]);
    // It counts on her dashboard and shows on the administrator's registry.
    expect(await row()).toMatchObject({
      status: 'VERIFIED',
      label: 'Q2 Influenza Immunization',
      detail: null,
    });
    const registryRow = (await w.registry.getImmunizations()).find(
      (r) => r.employeeId === ana.employeeId,
    );
    expect(registryRow).toMatchObject({
      bucket: 'UP_TO_DATE',
      latest: { vaccineType: 'Influenza', dose: 1 },
    });
    expect(await w.documents.listMine(ana)).toMatchObject([
      {
        docType: 'IMMUNIZATION',
        reviewStatus: 'APPROVED',
        cxrResult: 'NOT_APPLICABLE',
        titerResult: 'NOT_APPLICABLE',
      },
    ]);

    // She is told in the app, naming the vaccine; nothing is texted or emailed and nobody else hears of it.
    const notice = (await w.dispatcher.listMine(ana.id)).find(
      (n) => n.eventSubtype === 'IMMUNIZATION_APPROVED',
    );
    expect(notice).toMatchObject({
      eventType: 'INFORMATIONAL',
      message:
        'Your Influenza vaccination (dose 1) was approved and is now on your record.',
    });
    expect(w.sms.send).not.toHaveBeenCalled();
    expect(w.email.send).not.toHaveBeenCalled();
    expect(w.eventsOf(ana)).toHaveLength(1);
    expect(w.eventsOf(ben)).toHaveLength(0);
    // An immunization is not the annual clearance: nobody is cleared by it.
    expect(w.db.all('compliance_records')).toHaveLength(0);

    // A document can be reviewed once, so there is no way to record the dose or tell her twice.
    await expect(
      w.documents.review(admin, upload.id, {
        action: 'approve',
        signatureId: signature.id,
        vaccineType: 'Influenza',
        dose: 1,
        administeredDate: '2026-06-08',
      }),
    ).rejects.toThrow(/already been reviewed/);
    expect(w.db.all('immunizations')).toHaveLength(1);
    expect(w.eventsOf(ana)).toHaveLength(1);
  });

  it('a rejected immunization certificate records no dose and tells her why; a corrected one then counts', async () => {
    const w = buildWorld();
    const row = async () =>
      (
        (await w.dashboard.getOverview(ana)) as StaffOverview
      ).screeningProgress.items.find((i) => i.key === 'IMMUNIZATION')!;
    const first = await w.documents.upload(
      ana,
      exam(),
      { category: 'IMMUNIZATION', examDate: '2026-06-08' },
      'imm-key-2',
    );

    await w.documents.review(admin, first.id, {
      action: 'reject',
      reason: 'The card is cut off. Please upload the whole page.',
    });

    expect(w.db.all('immunizations')).toHaveLength(0);
    expect(await row()).toMatchObject({
      status: 'DUE',
      detail: 'Rejected, resubmit',
      reason: 'The card is cut off. Please upload the whole page.',
    });
    const notices = (await w.dispatcher.listMine(ana.id)).filter(
      (n) => n.eventSubtype === 'DOCUMENT_REJECTED',
    );
    expect(notices).toHaveLength(1);
    expect(notices[0].message).toContain('The card is cut off');
    expect(
      (await w.dispatcher.listMine(ana.id)).some(
        (n) => n.eventSubtype === 'IMMUNIZATION_APPROVED',
      ),
    ).toBe(false);

    // She uploads the whole page; this one is approved and counts.
    const second = await w.documents.upload(
      ana,
      exam(),
      { category: 'IMMUNIZATION', examDate: '2026-06-08' },
      'imm-key-3',
    );
    const signature = await w.signatures.upload(admin, PNG_SIGNATURE);
    await w.documents.review(admin, second.id, {
      action: 'approve',
      signatureId: signature.id,
      vaccineType: 'Hepatitis B',
      dose: 2,
      administeredDate: '2026-06-08',
    });
    expect(await row()).toMatchObject({
      status: 'VERIFIED',
      label: 'Hepatitis B Immunization',
    });
    expect(w.db.all('immunizations')).toHaveLength(1);
  });

  it('an approval with no dose is refused and the certificate stays pending: nothing is recorded and nobody is told', async () => {
    const w = buildWorld();
    const upload = await w.documents.upload(
      ana,
      exam(),
      { category: 'IMMUNIZATION', examDate: '2026-06-08' },
      'imm-key-4',
    );
    const signature = await w.signatures.upload(admin, PNG_SIGNATURE);

    await expect(
      w.documents.review(admin, upload.id, {
        action: 'approve',
        signatureId: signature.id,
      }),
    ).rejects.toThrow(/Record the vaccine/);
    await expect(
      w.documents.review(admin, upload.id, {
        action: 'approve',
        signatureId: signature.id,
        vaccineType: 'Influenza',
        dose: 1,
        administeredDate: '2026-06-08',
        cxrResult: 'CLEARED',
      }),
    ).rejects.toThrow(/does not apply to an immunization certificate/);

    expect(w.db.all('immunizations')).toHaveLength(0);
    expect(w.eventsOf(ana)).toHaveLength(0);
    expect(await w.documents.listMine(ana)).toMatchObject([
      { reviewStatus: 'PENDING' },
    ]);
  });

  it('an approval retried after a half-finished first attempt records one dose, with the corrected reading', async () => {
    const w = buildWorld();
    const upload = await w.documents.upload(
      ana,
      exam(),
      { category: 'IMMUNIZATION', examDate: '2026-06-08' },
      'imm-key-5',
    );
    // What a first attempt that wrote the dose and then failed to save the approval would have left behind.
    w.db.seed('immunizations', {
      employee_id: ana.id,
      document_id: upload.id,
      vaccine_type: 'Influenza',
      dose: 1,
      administered_date: '2026-06-08',
    });
    const signature = await w.signatures.upload(admin, PNG_SIGNATURE);

    await w.documents.review(admin, upload.id, {
      action: 'approve',
      signatureId: signature.id,
      vaccineType: 'Influenza',
      dose: 2,
      administeredDate: '2026-06-08',
    });

    expect(w.db.all('immunizations')).toMatchObject([
      { document_id: upload.id, dose: 2 },
    ]);
    expect(w.db.all('immunizations')).toHaveLength(1);
  });

  it('a logbook import: doses from a file land on the registry and the dashboard, nobody is told, the nightly scan sees what is overdue, and importing the file again changes nothing', async () => {
    const w = buildWorld();
    const imports = new ImportsService(
      { getClient: () => w.db.client } as unknown as SupabaseService,
      w.compliance,
      { get: () => undefined } as unknown as ConfigService,
    );
    const csv = [
      'employee_id,vaccine,dose,date_given,next_due,quarter',
      `${ana.employeeId},Influenza,1,2026-03-15,2999-03-15,Q1`,
      `${ben.employeeId},Hepatitis B,2,2025-01-10,2026-01-10,Q1`,
      '',
    ].join('\n');
    const file = { buffer: Buffer.from(csv), size: csv.length, originalname: 'doses.csv' } as Express.Multer.File;

    // The check says what will be saved, and what the nightly scan will make of it, and saves nothing.
    const report = await imports.check('IMMUNIZATION', file);
    expect(report).toMatchObject({ willAdd: 2, errors: [], canImport: true });
    expect(report.notes[0]).toContain('1 dose from this file is already past its next-due date');
    expect(w.db.all('immunizations')).toHaveLength(0);

    await imports.commit(admin, 'IMMUNIZATION', file);

    // The doses are the same records the registry's own form writes, so every reader sees them.
    expect(w.db.all('immunizations')).toMatchObject([
      { employee_id: ana.id, vaccine_type: 'Influenza', dose: 1, administered_date: '2026-03-15', next_due_date: '2999-03-15', quarter: 'Q1', document_id: null },
      { employee_id: ben.id, vaccine_type: 'Hepatitis B', dose: 2, administered_date: '2025-01-10', next_due_date: '2026-01-10', quarter: 'Q1', document_id: null },
    ]);
    const registry = await w.registry.getImmunizations();
    expect(registry.find((r) => r.employeeId === ana.employeeId)).toMatchObject({ bucket: 'UP_TO_DATE', latest: { vaccineType: 'Influenza', dose: 1 } });
    expect(registry.find((r) => r.employeeId === ben.employeeId)).toMatchObject({ bucket: 'OVERDUE', attention: { vaccineType: 'Hepatitis B' } });
    const dashboardRow = ((await w.dashboard.getOverview(ana)) as StaffOverview).screeningProgress.items.find((i) => i.key === 'IMMUNIZATION')!;
    expect(dashboardRow).toMatchObject({ status: 'VERIFIED', label: 'Q1 Influenza Immunization' });

    // An import is silent: no notice, no event, no text, no email. The nightly scan is what tells people, and it finds Ben's dose.
    expect(w.db.all('events')).toHaveLength(0);
    expect(w.sms.send).not.toHaveBeenCalled();
    expect(w.email.send).not.toHaveBeenCalled();
    expect((await w.immunizations.findOverdueDoses()).map((d) => d.employee_id)).toEqual([ben.id]);

    // The same file again adds nothing.
    await expect(imports.commit(admin, 'IMMUNIZATION', file)).rejects.toThrow(/nothing new to import/i);
    expect(w.db.all('immunizations')).toHaveLength(2);
  });

  it('an administrator sends a reminder to an overdue person: it reaches her in the app, by text and by email, from TB DOTS and not from an office the client has not confirmed', async () => {
    const w = buildWorld();
    jest.setSystemTime(new Date('2026-07-01T00:00:00.000Z')); // her deadline was 30 June and nothing was approved
    await w.nightlyScan(new Date());
    expect(w.recordOf(ana).status).toBe('OVERDUE');
    const textsBefore = w.sms.send.mock.calls.length;
    const emailsBefore = w.email.send.mock.calls.length;

    await w.classifier.sendManualReminder(w.recordOf(ana).id as string);

    const [notice] = (await w.dispatcher.listMine(ana.id)).filter(
      (n) => String(n.eventSubtype) === 'MANUAL_REMINDER',
    );
    expect(notice.message).toBe(
      'Manual reminder sent by TB DOTS: annual clearance overdue.',
    );
    const texts = w.sms.send.mock.calls.slice(
      textsBefore,
    ) as unknown as string[][];
    const emails = w.email.send.mock.calls.slice(
      emailsBefore,
    ) as unknown as string[][];
    expect(texts).toHaveLength(1);
    expect(texts[0][1]).toBe(
      'Reminder from TB DOTS: your annual clearance is overdue. Please submit your results as soon as possible.',
    );
    expect(emails).toHaveLength(1);
    const [to, subject, text, html] = emails[0]; // address, subject, plain text, HTML
    expect(to).toBe(ana.email);
    expect(subject).toBe('Reminder from VMMC TB DOTS');
    expect(text).toContain(
      'Reminder from TB DOTS: your annual clearance is overdue.',
    );
    expect(html).toContain('TB DOTS is following up on your clearance');
    expect(JSON.stringify([notice, texts, emails])).not.toMatch(
      /TB DOTS (Unit|Office)|TB (Data )?Head/i,
    );
  });

  it('a positive repeat result after clearance keeps her cleared but withdraws the certificate until the alert is dealt with', async () => {
    const w = buildWorld();
    await w.nightlyScan();
    const first = await w.documents.upload(
      ana,
      exam(),
      { category: 'APE', examDate: '2026-06-09' },
      'upload-key-6',
    );
    await approveWith(w, first.id, {
      cxrResult: 'CLEARED',
      genexpertResult: 'NOT_DETECTED',
    });
    await expect(
      w.registry.getClearanceCertificate(ana.id),
    ).resolves.toMatchObject({ examDate: '2026-06-09' });

    // A repeat X-ray comes back positive and is approved.
    const repeat = await w.documents.upload(
      ana,
      exam(),
      { category: 'APE', examDate: '2026-06-10' },
      'upload-key-7',
    );
    await approveWith(w, repeat.id, { cxrResult: 'INFILTRATE' });

    expect(w.recordOf(ana)).toMatchObject({
      status: 'COMPLIANT',
      clinical_status: 'CRITICAL',
    });
    expect(w.eventsOf(ana).map((e) => e.event_subtype)).toEqual([
      'FIRST_REMINDER',
      'CLEARANCE_RECORDED',
      'CLINICAL_ALERT',
    ]);
    expect(w.db.all('escalations')).toHaveLength(1);
    await expect(w.registry.getClearanceCertificate(ana.id)).rejects.toThrow(
      CLINICAL_HOLD,
    );
    expect(
      (await w.registry.getApe()).find((r) => r.employeeId === 'VMMC-26-0001'),
    ).toMatchObject({ bucket: 'OVERDUE', certificateAvailable: false });
  });

  it('a person added after the last scan still gets a record when they upload, and approval clears them', async () => {
    // The new-hire fix of Phase 1 item 5. The server has already created everyone's record for the year (that is remembered
    // for as long as it runs), and only then is Ana added: nothing but the on-the-spot creation can give her one.
    const w = buildWorld({ lateHires: [ana] });
    await w.compliance.ensureCurrentCycleRecords();
    expect(w.db.all('compliance_records').map((r) => r.employee_id)).toEqual([
      ben.id,
    ]);
    w.hire(ana);

    const uploaded = await w.documents.upload(
      ana,
      exam(),
      { category: 'APE', examDate: '2026-06-09' },
      'upload-key-5',
    );
    expect(w.db.all('documents')[0].compliance_record_id).toBe(
      w.recordOf(ana).id,
    ); // linked to a record made on the spot

    await approveWith(w, uploaded.id, {
      cxrResult: 'CLEARED',
      genexpertResult: 'NOT_DETECTED',
    });

    expect(w.recordOf(ana)).toMatchObject({
      status: 'COMPLIANT',
      approved_document_id: uploaded.id,
    });
    expect(
      (await w.registry.getClearanceCertificate(ana.id)).employee.fullName,
    ).toBe('Ana Reyes');
  });

  it("a positive result is closed by the physician's clearance: the person is cleared and told, the alert is resolved, and still no certificate", async () => {
    const w = buildWorld({ withUnitHead: true });
    await w.nightlyScan();
    const uploaded = await w.documents.upload(
      ana,
      exam(),
      { category: 'APE', examDate: '2026-06-09' },
      'upload-key-9',
    );
    await approveWith(w, uploaded.id, {
      cxrResult: 'INFILTRATE',
      genexpertResult: 'NOT_DETECTED',
    });
    // Critical, with an alert open for her unit head (and the administrator is told too).
    expect(w.recordOf(ana)).toMatchObject({
      status: 'NON_COMPLIANT',
      clinical_status: 'CRITICAL',
    });
    expect(w.db.all('escalations')).toMatchObject([
      { employee_id: ana.id, escalated_to_id: head.id, status: 'OPEN' },
    ]);
    const mailsBefore = w.email.send.mock.calls.length;
    const smsBefore = w.sms.send.mock.calls.length;

    // The administrator records the physician's clearance.
    const closed = await w.clinicalCases.close(admin, ana.id, {
      physicianName: 'Dr. Elena Cruz',
      clearanceDate: '2026-06-10',
      note: 'Ref 2026-0412',
    });

    expect(closed.escalationsResolved).toBe(1);
    expect(w.recordOf(ana)).toMatchObject({
      status: 'COMPLIANT',
      clinical_status: 'COMPLIANT',
      cleared_at: NOW.toISOString(),
      lead_time_days: 20, // approved on 10 June, due 30 June
    });
    expect(w.db.all('escalations')[0]).toMatchObject({
      status: 'RESOLVED',
      resolved_at: NOW.toISOString(),
    });

    // She is told in the app only. An informational notice is never texted or emailed.
    // (The clock is frozen here, so the notices share one time and the order between them is not asserted.)
    const bell = (await w.dispatcher.listMine(ana.id)) as {
      eventSubtype: string;
      eventType: string;
    }[];
    expect(bell.map((n) => n.eventSubtype).sort()).toEqual([
      'CLINICAL_ALERT',
      'CRITICAL_CASE_CLOSED',
      'FIRST_REMINDER',
    ]);
    expect(
      bell.find((n) => n.eventSubtype === 'CRITICAL_CASE_CLOSED'),
    ).toMatchObject({ eventType: 'INFORMATIONAL' });
    expect(w.email.send.mock.calls.length).toBe(mailsBefore);
    expect(w.sms.send.mock.calls.length).toBe(smsBefore);

    // Her own screens and the registry now show a cleared person, with who cleared her.
    expect(await w.compliance.getDossier(ana, ana.id)).toMatchObject({
      status: 'COMPLIANT',
      clinicalStatus: 'COMPLIANT',
    });
    expect(
      (await w.registry.getApe()).find((r) => r.employeeId === 'VMMC-26-0001'),
    ).toMatchObject({
      bucket: 'UP_TO_DATE',
      certificateAvailable: false,
      clinicalClearance: {
        physicianName: 'Dr. Elena Cruz',
        clearanceDate: '2026-06-10',
      },
    });

    // The certificate would print the infiltrate beside "fit for duty", so it is not issued, with the reason.
    await expect(w.registry.getClearanceCertificate(ana.id)).rejects.toThrow(
      /not issued for a positive result/,
    );

    // The record of who did it.
    expect(w.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: admin.id,
        action: 'CRITICAL_CASE_CLOSED',
      }),
    );

    // Past the deadline there is nothing left to chase or breach: she is cleared.
    const eventsNow = w.eventsOf(ana).length;
    await w.nightlyScan(new Date('2026-07-05T00:00:00.000Z'));
    expect(w.eventsOf(ana)).toHaveLength(eventsNow);
    expect(w.recordOf(ana).status).toBe('COMPLIANT');
  });

  it('an overdue person is escalated: the unit head and the administrator are told, the head acknowledges, only the administrator resolves', async () => {
    // Ana's window opened on 6 June and her deadline was 30 June. Nobody approves anything, so on 1 July the scan breaches her.
    const w = buildWorld({ withUnitHead: true });
    await w.nightlyScan(); // 10 June: her first reminder
    expect(w.db.all('escalations')).toHaveLength(0);

    jest.setSystemTime(new Date('2026-07-01T00:00:00.000Z'));
    await w.nightlyScan(new Date());

    // The breach: her record is Overdue and one escalation is open, held by her unit head, one day late.
    expect(w.recordOf(ana).status).toBe('OVERDUE');
    const [escalation] = w.db.all('escalations');
    expect(w.db.all('escalations')).toHaveLength(1);
    expect(escalation).toMatchObject({
      employee_id: ana.id,
      escalated_to_id: head.id,
      status: 'OPEN',
      breach_duration_days: 1,
    });

    // The unit head and the administrator are each told, in the app and by email, with their own notice event. Not Ana, not Ben.
    const notices = w.db
      .all('events')
      .filter((e) => e.event_subtype === 'ESCALATION_NOTICE');
    expect(notices.map((e) => e.employee_id)).toEqual([head.id, admin.id]);
    expect(String(notices[0].message)).toContain(
      'Escalation opened for Ana Reyes (VMMC-26-0001, Pulmonary Medicine)',
    );
    const mailedTo = w.email.send.mock.calls.map((call) => call[0]);
    expect(mailedTo).toEqual(
      expect.arrayContaining([ana.email, head.email, admin.email]),
    );
    expect(mailedTo).not.toContain(ben.email);
    expect(await w.dispatcher.listMine(head.id)).toMatchObject([
      { eventSubtype: 'ESCALATION_NOTICE', eventType: 'EXCEPTION' },
    ]);
    const anaBell = (await w.dispatcher.listMine(ana.id)) as {
      eventSubtype: string;
    }[];
    expect(anaBell.map((n) => n.eventSubtype)).not.toContain(
      'ESCALATION_NOTICE',
    );

    // The next night's scan finds the breach already recorded: no second escalation and no second notice.
    const mailsBefore = w.email.send.mock.calls.length;
    await w.nightlyScan(new Date());
    expect(w.db.all('escalations')).toHaveLength(1);
    expect(w.email.send.mock.calls.length).toBe(mailsBefore);

    // The head can acknowledge but not resolve; the administrator resolves.
    jest.setSystemTime(new Date('2026-07-01T01:30:00.000Z'));
    await w.escalations.acknowledge(head, String(escalation.id));
    expect(w.db.all('escalations')[0]).toMatchObject({
      status: 'ACKNOWLEDGED',
      acknowledged_at: '2026-07-01T01:30:00.000Z',
    });
    await expect(
      w.escalations.resolve(head, String(escalation.id)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await w.escalations.resolve(admin, String(escalation.id));
    expect(w.db.all('escalations')[0].status).toBe('RESOLVED');
  });
});

describe('Golden path: the reminders, from the open window to the three-month notice', () => {
  it('waits while her file is being reviewed, comes back when it is turned down, and goes on weekly after the deadline until the three-month notice', async () => {
    const w = buildWorld();
    /** The 8 a.m. check of one day in Manila, and what it newly sent her. */
    const check = async (day: string) => {
      jest.setSystemTime(new Date(`${day}T08:00:00+08:00`));
      const before = w.eventsOf(ana).length;
      await w.nightlyScan(new Date());
      return w.eventsOf(ana).slice(before).map((e) => e.event_subtype as string);
    };

    // Her window opened on 6 June, her birthday is the 20th and her deadline the 30th.
    expect(await check('2026-06-10')).toEqual(['FIRST_REMINDER']);
    const uploaded = await w.documents.upload(
      ana,
      exam(),
      { category: 'APE', examDate: '2026-06-09' },
      'upload-key-waiting',
    );
    expect(await check('2026-06-20')).toEqual([]); // her birthday, but the file is waiting
    expect(await check('2026-06-21')).toEqual([]);

    jest.setSystemTime(new Date('2026-06-22T10:00:00+08:00'));
    await w.documents.review(admin, uploaded.id, {
      action: 'reject',
      reason: 'The image is blurry.',
    });
    expect(await check('2026-06-23')).toEqual(['WEEKLY_REMINDER']); // not the birthday notice, three days late
    expect(await check('2026-06-30')).toEqual(['WEEKLY_REMINDER']);
    expect(await check('2026-07-01')).toEqual(['SLA_BREACH']);

    // Then every single day for three months.
    const later: [string, string][] = [];
    for (
      let date = new Date('2026-07-02T00:00:00Z');
      date <= new Date('2026-09-30T00:00:00Z');
      date.setUTCDate(date.getUTCDate() + 1)
    ) {
      const day = date.toISOString().slice(0, 10);
      for (const subtype of await check(day)) later.push([day, subtype]);
    }

    const weekly = ['07-08', '07-15', '07-22', '07-29', '08-05', '08-12', '08-19', '08-26', '09-02', '09-09', '09-16'];
    expect(later).toEqual([
      ...weekly.map((day) => [`2026-${day}`, 'OVERDUE_REMINDER']),
      ['2026-09-18', 'THREE_MONTH_HR_NOTICE'], // 90 days after her birthday, and nothing after it
    ]);
  });
});
