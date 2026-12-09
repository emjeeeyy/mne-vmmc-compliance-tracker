import { BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { EmployeeContext } from '../auth/types/role';
import { EventClassifierService } from '../monitoring/event-classifier.service';
import { SignaturesService } from '../signatures/signatures.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ImmunizationsService } from '../tracking/immunizations.service';
import { createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { DocumentsService } from './documents.service';

const EMPLOYEE: EmployeeContext = {
  id: 'employee-1',
  authUserId: 'auth-1',
  employeeId: 'VMMC-24-0009',
  fullName: 'Test Employee',
  jobTitle: 'Staff Nurse',
  email: 'test@vmmc.gov.ph',
  role: 'STAFF',
  departmentId: 'dept-1',
  birthDate: '1990-01-01',
  twoFactorEnabled: false,
};

const PDF_BUFFER = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(20)]);

const EXISTING_ROW = {
  id: 'doc-existing',
  doc_type: 'APE',
  cxr_result: 'CLEARED',
  genexpert_result: 'NOT_APPLICABLE',
  titer_result: 'NOT_APPLICABLE',
  exam_date: '2026-06-15',
  review_status: 'PENDING',
  file_type: 'application/pdf',
  file_size_bytes: PDF_BUFFER.length,
  uploaded_at: '2026-06-15T00:00:00Z',
};

function buildService(chainResults: { data: unknown; error: unknown }[], storageUploadError: unknown = null) {
  const { client, calls } = createSupabaseClientMock(chainResults);
  (client as unknown as { storage: unknown }).storage = {
    from: jest.fn(() => ({
      upload: jest.fn().mockResolvedValue({ error: storageUploadError }),
    })),
  };
  const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
  const complianceRecordService = {
    getCurrentCycleRecordId: jest.fn().mockResolvedValue('record-1'),
  } as unknown as ComplianceRecordService;
  const signaturesService = {
    assertOwnedByAdmin: jest.fn().mockResolvedValue(undefined),
  } as unknown as SignaturesService;
  const eventClassifierService = {
    classify: jest.fn().mockResolvedValue(undefined),
    classifyDocumentRejected: jest.fn().mockResolvedValue(undefined),
    classifyHepBTiterApproved: jest.fn().mockResolvedValue(true),
    classifyImmunizationApproved: jest.fn().mockResolvedValue(true),
  } as unknown as EventClassifierService;
  const immunizationsService = {
    createFromDocument: jest.fn().mockResolvedValue({ id: 'dose-1', created: true }),
    removeFromDocument: jest.fn().mockResolvedValue(undefined),
  } as unknown as ImmunizationsService;

  const service = new DocumentsService(supabaseService, complianceRecordService, signaturesService, eventClassifierService, immunizationsService);
  return { service, calls, client, complianceRecordService, signaturesService, eventClassifierService, immunizationsService };
}

describe('DocumentsService.upload — idempotency (double-submit never duplicates a row)', () => {
  it('returns the existing row immediately when the idempotency key already matches a row — no insert attempted', async () => {
    const { service, calls } = buildService([
      { data: EXISTING_ROW, error: null }, // the idempotency-key lookup finds the first submission's row
    ]);

    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;
    const result = await service.upload(EMPLOYEE, file, { category: 'APE', examDate: '2026-06-15', cxrResult: 'CLEARED' }, 'same-key-123');

    expect(result.id).toBe('doc-existing');
    expect(calls).toEqual(['documents']); // only the lookup — no storage upload, no insert
  });

  it('two concurrent requests with the same key that both pass the initial check still end up as one row', async () => {
    // Simulates the race: request A's lookup misses (row doesn't exist yet), it proceeds to
    // insert, but request B already committed a row with the same idempotency_key in between —
    // so A's own insert hits a unique-violation (23505), and the code must recover by fetching
    // and returning B's row, rather than erroring out or silently creating a duplicate.
    const { service, calls } = buildService([
      { data: null, error: null }, // idempotency-key lookup: not found yet
      { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }, // insert loses the race
      { data: EXISTING_ROW, error: null }, // recovery fetch returns the winning row
    ]);

    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;
    const result = await service.upload(EMPLOYEE, file, { category: 'APE', examDate: '2026-06-15', cxrResult: 'CLEARED' }, 'same-key-123');

    expect(result.id).toBe('doc-existing');
    expect(calls).toEqual(['documents', 'documents', 'documents']);
  });

  it('a genuinely new idempotency key proceeds to a real insert', async () => {
    const newRow = { ...EXISTING_ROW, id: 'doc-new' };
    const { service, calls } = buildService([
      { data: null, error: null }, // idempotency-key lookup: not found
      { data: newRow, error: null }, // insert succeeds
    ]);

    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;
    const result = await service.upload(EMPLOYEE, file, { category: 'APE', examDate: '2026-06-15', cxrResult: 'CLEARED' }, 'brand-new-key');

    expect(result.id).toBe('doc-new');
    expect(calls).toEqual(['documents', 'documents']);
  });
});

describe('DocumentsService.upload — upload gateway validation', () => {
  it('rejects a file over the 5MB limit before ever touching the database', async () => {
    const { service, calls } = buildService([]);
    const oversized = { buffer: PDF_BUFFER, size: 6 * 1024 * 1024 } as Express.Multer.File;

    await expect(service.upload(EMPLOYEE, oversized, { category: 'APE', examDate: '2026-06-15', cxrResult: 'CLEARED' })).rejects.toThrow(
      BadRequestException,
    );
    expect(calls).toEqual([]);
  });

  it('rejects a file whose magic bytes are not pdf/png/jpeg, regardless of claimed size', async () => {
    const { service, calls } = buildService([]);
    const notARealDocument = { buffer: Buffer.from('just text'), size: 100 } as Express.Multer.File;

    await expect(
      service.upload(EMPLOYEE, notARealDocument, { category: 'APE', examDate: '2026-06-15', cxrResult: 'CLEARED' }),
    ).rejects.toThrow(BadRequestException);
    expect(calls).toEqual([]);
  });

  it('rejects an exam date that has not happened yet, before touching the database or storage', async () => {
    const { service, calls, complianceRecordService } = buildService([]);
    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;

    await expect(service.upload(EMPLOYEE, file, { category: 'APE', examDate: '2999-01-01' })).rejects.toThrow(/cannot be in the future/);
    await expect(service.upload(EMPLOYEE, file, { category: 'HEPB_TITER', examDate: '2999-01-01' })).rejects.toThrow(BadRequestException);

    expect(calls).toEqual([]);
    expect(complianceRecordService.getCurrentCycleRecordId).not.toHaveBeenCalled();
  });

  it('rejects an upload with no file at all', async () => {
    const { service } = buildService([]);
    await expect(
      service.upload(EMPLOYEE, undefined, { category: 'APE', examDate: '2026-06-15', cxrResult: 'CLEARED' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('accepts an APE upload with no result at all: the reviewer records it at approval, so no result is stored yet', async () => {
    const pendingRow = { ...EXISTING_ROW, id: 'doc-no-result', cxr_result: 'NOT_APPLICABLE' };
    const { service, client } = buildService([{ data: pendingRow, error: null }]);
    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;

    const result = await service.upload(EMPLOYEE, file, { category: 'APE', examDate: '2026-06-15' });

    expect(result.id).toBe('doc-no-result');
    const insertArg = client.from.mock.results[0].value.insert.mock.calls[0][0];
    expect(insertArg.cxr_result).toBe('NOT_APPLICABLE');
    expect(insertArg.genexpert_result).toBe('NOT_APPLICABLE');
    expect(insertArg.titer_result).toBe('NOT_APPLICABLE');
    expect(insertArg.review_status).toBe('PENDING');
  });

  it('keeps a result an older client still sends, as a pre-fill for the reviewer, but only for the right category', async () => {
    const { service, client } = buildService([{ data: EXISTING_ROW, error: null }]);
    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;

    await service.upload(EMPLOYEE, file, { category: 'APE', examDate: '2026-06-15', cxrResult: 'INFILTRATE', titerResult: 'REACTIVE' });

    const insertArg = client.from.mock.results[0].value.insert.mock.calls[0][0];
    expect(insertArg.cxr_result).toBe('INFILTRATE');
    expect(insertArg.titer_result).toBe('NOT_APPLICABLE'); // a titer does not belong on an APE upload
  });
});

describe('DocumentsService.upload — category branching (Hep B Titers)', () => {
  it('a HEPB_TITER upload never looks up the APE compliance cycle, and stores doc_type/titer_result/a null compliance_record_id', async () => {
    // The whole point of this test: upload() used to fetch the current-cycle APE record
    // unconditionally for every upload. A Hep B Titer must never trigger that lookup, or its
    // later approval would overwrite the employee's real APE compliance_records row (see the
    // comment above this branch in documents.service.ts) with a document that was never an
    // X-ray/GeneXpert result.
    const titerRow = {
      id: 'doc-titer-1',
      doc_type: 'HEPB_TITER',
      cxr_result: 'NOT_APPLICABLE',
      genexpert_result: 'NOT_APPLICABLE',
      titer_result: 'REACTIVE',
      exam_date: '2026-06-15',
      review_status: 'PENDING',
      file_type: 'application/pdf',
      file_size_bytes: PDF_BUFFER.length,
      uploaded_at: '2026-06-15T00:00:00Z',
    };
    const { service, calls, client, complianceRecordService } = buildService([
      { data: titerRow, error: null }, // no idempotency key supplied, so this is the only .from() call: the insert
    ]);

    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;
    const result = await service.upload(EMPLOYEE, file, {
      category: 'HEPB_TITER',
      examDate: '2026-06-15',
      titerResult: 'REACTIVE',
    });

    expect(result.id).toBe('doc-titer-1');
    expect(calls).toEqual(['documents']);
    expect(complianceRecordService.getCurrentCycleRecordId).not.toHaveBeenCalled();

    const insertArg = client.from.mock.results[0].value.insert.mock.calls[0][0];
    expect(insertArg.doc_type).toBe('HEPB_TITER');
    expect(insertArg.compliance_record_id).toBeNull();
    expect(insertArg.titer_result).toBe('REACTIVE');
  });

  it('accepts a HEPB_TITER upload with no titer result (the reviewer records it), still without touching the APE cycle', async () => {
    const titerRow = { ...EXISTING_ROW, id: 'doc-titer-2', doc_type: 'HEPB_TITER', cxr_result: 'NOT_APPLICABLE' };
    const { service, client, complianceRecordService } = buildService([{ data: titerRow, error: null }]);
    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;

    await service.upload(EMPLOYEE, file, { category: 'HEPB_TITER', examDate: '2026-06-15' });

    const insertArg = client.from.mock.results[0].value.insert.mock.calls[0][0];
    expect(insertArg.titer_result).toBe('NOT_APPLICABLE');
    expect(insertArg.compliance_record_id).toBeNull();
    expect(complianceRecordService.getCurrentCycleRecordId).not.toHaveBeenCalled();
  });

  it('an APE upload still looks up the current compliance cycle, unchanged from before this feature', async () => {
    const newRow = { ...EXISTING_ROW, id: 'doc-ape-1' };
    const { service, complianceRecordService } = buildService([{ data: newRow, error: null }]);
    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;

    await service.upload(EMPLOYEE, file, { category: 'APE', examDate: '2026-06-15', cxrResult: 'CLEARED' });

    expect(complianceRecordService.getCurrentCycleRecordId).toHaveBeenCalledWith(EMPLOYEE.id);
  });
});

describe('DocumentsService.upload — optional metadata fields (title/facilityName/notes)', () => {
  it('persists title/facilityName/notes into the insert payload when provided', async () => {
    const row = { ...EXISTING_ROW, id: 'doc-meta-1', title: 'Chest Radiograph Report 2026', facility_name: 'VMMC Radiology Wing', notes: 'Patient reports mild cough.' };
    const { service, client } = buildService([{ data: row, error: null }]);
    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;

    const result = await service.upload(EMPLOYEE, file, {
      category: 'APE',
      examDate: '2026-06-15',
      cxrResult: 'CLEARED',
      title: 'Chest Radiograph Report 2026',
      facilityName: 'VMMC Radiology Wing',
      notes: 'Patient reports mild cough.',
    });

    const insertArg = client.from.mock.results[0].value.insert.mock.calls[0][0];
    expect(insertArg.title).toBe('Chest Radiograph Report 2026');
    expect(insertArg.facility_name).toBe('VMMC Radiology Wing');
    expect(insertArg.notes).toBe('Patient reports mild cough.');
    expect(result.title).toBe('Chest Radiograph Report 2026');
    expect(result.facilityName).toBe('VMMC Radiology Wing');
    expect(result.notes).toBe('Patient reports mild cough.');
  });

  it('inserts null for title/facilityName/notes when omitted — they stay genuinely optional', async () => {
    const { service, client } = buildService([{ data: EXISTING_ROW, error: null }]);
    const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;

    await service.upload(EMPLOYEE, file, { category: 'APE', examDate: '2026-06-15', cxrResult: 'CLEARED' });

    const insertArg = client.from.mock.results[0].value.insert.mock.calls[0][0];
    expect(insertArg.title).toBeNull();
    expect(insertArg.facility_name).toBeNull();
    expect(insertArg.notes).toBeNull();
  });
});

describe('DocumentsService.getReviewQueue — carries the new metadata fields through', () => {
  it('maps title/facilityName/notes onto each returned row', async () => {
    const ADMIN: EmployeeContext = { ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' };
    const queueRow = {
      id: 'doc-1',
      doc_type: 'APE',
      cxr_result: 'CLEARED',
      genexpert_result: 'NOT_APPLICABLE',
      titer_result: 'NOT_APPLICABLE',
      title: 'Chest Radiograph Report 2026',
      facility_name: 'VMMC Radiology Wing',
      notes: 'Patient reports mild cough.',
      exam_date: '2026-06-15',
      uploaded_at: '2026-06-15T00:00:00Z',
      employees: {
        id: EMPLOYEE.id,
        employee_id: EMPLOYEE.employeeId,
        full_name: EMPLOYEE.fullName,
        job_title: EMPLOYEE.jobTitle,
        department_id: EMPLOYEE.departmentId,
        departments: { name: 'Radiology', code: 'RAD' },
      },
    };
    const { service } = buildService([
      { data: [queueRow], error: null }, // the pending documents query
    ]);

    const [result] = await service.getReviewQueue(ADMIN);

    expect(result.title).toBe('Chest Radiograph Report 2026');
    expect(result.facilityName).toBe('VMMC Radiology Wing');
    expect(result.notes).toBe('Patient reports mild cough.');
  });
});

describe('DocumentsService.listMine — review fields for the "My Clearance & Logs" table', () => {
  const baseRow = { ...EXISTING_ROW, title: null, facility_name: null, notes: null };

  it('maps the reviewer name, review time, and rejection reason onto each row', async () => {
    const { service } = buildService([{
      data: [{ ...baseRow, review_status: 'REJECTED', reviewed_at: '2026-06-20T03:00:00Z', rejection_reason: 'Image is blurry.', review_notes: 'Re-scan at higher resolution.', reviewer: { full_name: 'Dr. M. Garcia' } }],
      error: null,
    }]);

    const [doc] = await service.listMine(EMPLOYEE);

    expect(doc.reviewStatus).toBe('REJECTED');
    expect(doc.reviewedBy).toBe('Dr. M. Garcia');
    expect(doc.reviewedAt).toBe('2026-06-20T03:00:00Z');
    expect(doc.rejectionReason).toBe('Image is blurry.');
    expect(doc.reviewNotes).toBe('Re-scan at higher resolution.');
  });

  it('a not-yet-reviewed document has no reviewer instead of throwing on the missing join', async () => {
    const { service } = buildService([{
      data: [{ ...baseRow, reviewed_at: null, rejection_reason: null, reviewer: null }],
      error: null,
    }]);

    const [doc] = await service.listMine(EMPLOYEE);

    expect(doc.reviewedBy).toBeNull();
    expect(doc.reviewedAt).toBeNull();
    expect(doc.rejectionReason).toBeNull();
  });

  it('accepts the reviewer join in array form too (supabase-js can type to-one embeds as arrays)', async () => {
    const { service } = buildService([{
      data: [{ ...baseRow, review_status: 'APPROVED', reviewed_at: '2026-06-20T03:00:00Z', rejection_reason: null, reviewer: [{ full_name: 'Dr. M. Garcia' }] }],
      error: null,
    }]);

    const [doc] = await service.listMine(EMPLOYEE);

    expect(doc.reviewedBy).toBe('Dr. M. Garcia');
  });

  it("only ever queries the caller's own documents", async () => {
    const { service, client } = buildService([{ data: [], error: null }]);

    await service.listMine(EMPLOYEE);

    const chain = (client.from as jest.Mock).mock.results[0].value as { eq: jest.Mock };
    expect(chain.eq).toHaveBeenCalledWith('employee_id', EMPLOYEE.id);
  });

  describe('sendAgain: which rejection the person still has to redo', () => {
    const row = (id: string, review_status: string, uploaded_at: string, doc_type = 'HEPB_TITER') => ({
      ...baseRow, id, doc_type, review_status, uploaded_at, compliance_record_id: null, reviewed_at: null, rejection_reason: null, reviewer: null,
    });

    it('is true only on the newest rejection of a category; the older one is history', async () => {
      const { service } = buildService([{
        // listMine asks newest first
        data: [row('new', 'REJECTED', '2026-05-01T01:00:00Z'), row('old', 'REJECTED', '2026-04-01T01:00:00Z')],
        error: null,
      }]);

      const docs = await service.listMine(EMPLOYEE);

      expect(docs.map((d) => [d.id, d.sendAgain])).toEqual([['new', true], ['old', false]]);
    });

    it('is false on a rejection that a newer upload has already answered', async () => {
      const { service } = buildService([{
        data: [row('resent', 'PENDING', '2026-05-01T01:00:00Z'), row('rejected', 'REJECTED', '2026-04-01T01:00:00Z')],
        error: null,
      }]);

      const docs = await service.listMine(EMPLOYEE);

      expect(docs.map((d) => [d.id, d.sendAgain])).toEqual([['resent', false], ['rejected', false]]);
    });

    it('is false on an upload that was not rejected', async () => {
      const { service } = buildService([{ data: [row('ok', 'APPROVED', '2026-05-01T01:00:00Z', 'APE')], error: null }]);

      const [doc] = await service.listMine(EMPLOYEE);

      expect(doc.sendAgain).toBe(false);
    });

    it('keeps the exam link out of what it sends back (the screen has no use for it)', async () => {
      const { service } = buildService([{ data: [row('a', 'REJECTED', '2026-05-01T01:00:00Z', 'APE')], error: null }]);

      const [doc] = await service.listMine(EMPLOYEE);

      expect(doc).not.toHaveProperty('compliance_record_id');
      expect(doc).not.toHaveProperty('complianceRecordId');
    });

    it('asks the database for the exam link, which the rule needs to tell one X-ray exam from another', async () => {
      const { service, client } = buildService([{ data: [], error: null }]);

      await service.listMine(EMPLOYEE);

      const chain = (client.from as jest.Mock).mock.results[0].value as { select: jest.Mock };
      expect(chain.select.mock.calls[0][0]).toContain('compliance_record_id');
    });
  });
});

/** What an approved exam (APE) with no compliance_record_id asks the database for after the approving update. */
const APE_LINK_RESULTS = [
  { data: null, error: null }, // update documents.compliance_record_id (the link)
  { data: null, error: null }, // update compliance_records.approved_document_id
  { data: null, error: null }, // re-select the record
];

/** A pending document row as review() reads it: category plus whatever result values it carries (the pre-fill). */
const pendingDoc = (over: Record<string, unknown> = {}) => ({
  id: 'doc-1', employee_id: EMPLOYEE.id, compliance_record_id: null, review_status: 'PENDING',
  doc_type: 'APE', cxr_result: 'NOT_APPLICABLE', genexpert_result: 'NOT_APPLICABLE', titer_result: 'NOT_APPLICABLE',
  ...over,
});

describe('DocumentsService.review — compliance_records is only ever touched for APE documents', () => {
  const ADMIN: EmployeeContext = { ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' };

  it('approving a document with a null compliance_record_id (e.g. a Hep B Titer) never calls the event classifier or touches compliance_records', async () => {
    const { service, calls, eventClassifierService } = buildService([
      { data: pendingDoc({ doc_type: 'HEPB_TITER' }), error: null }, // find document
      { data: null, error: null }, // update review_status -> APPROVED
    ]);

    const result = await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', titerResult: 'REACTIVE' });

    expect(result.message).toBe('Document approved.');
    expect(calls).toEqual(['documents', 'documents']);
    expect(eventClassifierService.classify).not.toHaveBeenCalled();
  });

  // Found in the 3 Dec 2026 review: an exam uploaded before its person had a record for the year was approved with nothing
  // linked, so the approval changed nothing and the person stayed "Pending" with no sign of why.
  it('approving an exam that was never linked to a record links it to the current one (created if missing) and runs the checks', async () => {
    const record = { id: 'record-1', employee_id: EMPLOYEE.id, cycle_year: 2026 };
    const { service, client, calls, complianceRecordService, eventClassifierService } = buildService([
      { data: pendingDoc(), error: null }, // find document
      { data: null, error: null }, // update review_status -> APPROVED
      { data: null, error: null }, // link: documents.compliance_record_id
      { data: null, error: null }, // compliance_records.approved_document_id
      { data: record, error: null }, // re-select the record
    ]);

    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED' });

    expect(complianceRecordService.getCurrentCycleRecordId).toHaveBeenCalledWith(EMPLOYEE.id);
    expect(calls).toEqual(['documents', 'documents', 'documents', 'compliance_records', 'compliance_records']);
    const linkUpdate = ((client.from as jest.Mock).mock.results[2].value as { update: jest.Mock }).update;
    expect(linkUpdate).toHaveBeenCalledWith({ compliance_record_id: 'record-1' });
    expect(eventClassifierService.classify).toHaveBeenCalledWith(record, expect.any(Date));
  });

  it('an exam already linked to a record is not looked up again', async () => {
    const { service, calls, complianceRecordService } = buildService([
      { data: pendingDoc({ compliance_record_id: 'record-9' }), error: null },
      { data: null, error: null },
      { data: null, error: null },
      { data: null, error: null },
    ]);

    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED' });

    expect(complianceRecordService.getCurrentCycleRecordId).not.toHaveBeenCalled();
    expect(calls).toEqual(['documents', 'documents', 'compliance_records', 'compliance_records']);
  });

  it('when no record can be made for the person, the approval still succeeds and nothing else is touched', async () => {
    const { service, calls, complianceRecordService, eventClassifierService } = buildService([
      { data: pendingDoc(), error: null },
      { data: null, error: null },
    ]);
    (complianceRecordService.getCurrentCycleRecordId as jest.Mock).mockResolvedValueOnce(null);

    await expect(service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED' })).resolves.toMatchObject({ message: 'Document approved.' });

    expect(calls).toEqual(['documents', 'documents']);
    expect(eventClassifierService.classify).not.toHaveBeenCalled();
  });

  it('a failed follow-up check does not turn a saved approval into an error (the nightly scan runs it again)', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, eventClassifierService } = buildService([
      { data: pendingDoc({ compliance_record_id: 'record-9' }), error: null },
      { data: null, error: null }, // update review_status -> APPROVED
      { data: null, error: null }, // compliance_records.approved_document_id
      { data: { id: 'record-9', employee_id: EMPLOYEE.id }, error: null }, // re-select the record
    ]);
    (eventClassifierService.classify as jest.Mock).mockRejectedValueOnce(new Error('database blip'));

    await expect(service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED' })).resolves.toMatchObject({ message: 'Document approved.' });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('database blip'));
    logged.mockRestore();
  });
});

describe('DocumentsService.review - nobody reviews their own document', () => {
  // Administrators are not screened, so this is a guard for the API rather than something the screens can reach.
  const ADMIN: EmployeeContext = { ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' };

  it('refuses an approval of a document the reviewer uploaded, and writes nothing', async () => {
    const { service, calls, eventClassifierService } = buildService([{ data: pendingDoc({ employee_id: 'admin-1' }), error: null }]);

    await expect(service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED', genexpertResult: 'NOT_DETECTED' })).rejects.toBeInstanceOf(ForbiddenException);

    expect(calls).toEqual(['documents']); // only the lookup
    expect(eventClassifierService.classify).not.toHaveBeenCalled();
  });

  it("refuses a rejection of the reviewer's own document too", async () => {
    const { service, calls } = buildService([{ data: pendingDoc({ employee_id: 'admin-1' }), error: null }]);

    await expect(service.review(ADMIN, 'doc-1', { action: 'reject', reason: 'blurry' })).rejects.toBeInstanceOf(ForbiddenException);

    expect(calls).toEqual(['documents']);
  });

  it("still lets an administrator review somebody else's document", async () => {
    const { service } = buildService([
      { data: pendingDoc({ doc_type: 'HEPB_TITER' }), error: null },
      { data: null, error: null },
    ]);

    await expect(service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', titerResult: 'REACTIVE' })).resolves.toMatchObject({ message: 'Document approved.' });
  });
});

describe('DocumentsService.review — the reviewer\'s findings are recorded with an approval', () => {
  const ADMIN: EmployeeContext = { ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' };
  // An exam with no record link also links itself to the on-demand record: the link update, the record update and the re-select.
  const pendingChain = () => [
    { data: pendingDoc(), error: null },
    { data: null, error: null },
    ...APE_LINK_RESULTS,
  ];

  function updatePayload(client: { from: jest.Mock }) {
    const updateChain = (client.from as jest.Mock).mock.results[1].value as { update: jest.Mock };
    return updateChain.update.mock.calls[0][0] as Record<string, unknown>;
  }

  it('saves trimmed findings as review_notes', async () => {
    const { service, client } = buildService(pendingChain());
    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED', notes: '  No active infiltrates.  ' });
    expect(updatePayload(client).review_notes).toBe('No active infiltrates.');
  });

  it('stores null (not an empty string) when no findings were entered', async () => {
    const { service, client } = buildService(pendingChain());
    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED', notes: '   ' });
    expect(updatePayload(client).review_notes).toBeNull();
  });
});

describe('DocumentsService.review — only the TB DOTS administrator may review', () => {
  // Real gap this closes: the route used to allow a unit head of the same department. They could never approve (the
  // signature endpoints are ADMIN-only) but could reject any pending document in their department through the API.
  const approve = { action: 'approve' as const, signatureId: 'sig-1', cxrResult: 'CLEARED' as const };
  const reject = { action: 'reject' as const, reason: 'Blurry scan.' };

  it.each([
    ['a unit head of the document owner\'s own department', { role: 'UNIT_HEAD' as const, departmentId: EMPLOYEE.departmentId }],
    ['a unit head of another department', { role: 'UNIT_HEAD' as const, departmentId: 'dept-other' }],
    ['a plain staff member', { role: 'STAFF' as const }],
  ])('refuses %s, approving or rejecting, before touching the database', async (_label, who) => {
    const caller: EmployeeContext = { ...EMPLOYEE, id: 'caller-1', ...who };
    for (const dto of [approve, reject]) {
      const { service, calls, signaturesService, eventClassifierService } = buildService([]);
      await expect(service.review(caller, 'doc-1', dto)).rejects.toThrow(ForbiddenException);
      expect(calls).toEqual([]); // not even the document lookup: a refused caller learns nothing about it
      expect(signaturesService.assertOwnedByAdmin).not.toHaveBeenCalled();
      expect(eventClassifierService.classify).not.toHaveBeenCalled();
      expect(eventClassifierService.classifyDocumentRejected).not.toHaveBeenCalled();
    }
  });

  it('still lets an admin reject (the one thing a unit head could do before)', async () => {
    const admin: EmployeeContext = { ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' };
    const { service, eventClassifierService } = buildService([
      { data: pendingDoc(), error: null }, // find document
      { data: null, error: null }, // update -> REJECTED
    ]);
    await expect(service.review(admin, 'doc-1', reject)).resolves.toEqual({ message: 'Document rejected.' });
    expect(eventClassifierService.classifyDocumentRejected).toHaveBeenCalledTimes(1);
  });
});

describe('DocumentsService.review — the reviewer records the result, not the staff member', () => {
  const ADMIN: EmployeeContext = { ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' };
  const chainFor = (doc: Record<string, unknown>) => [
    { data: doc, error: null }, // find document
    { data: null, error: null }, // update documents
    ...APE_LINK_RESULTS, // only used by an exam that has no record link yet
  ];
  const updatePayload = (client: { from: jest.Mock }) =>
    ((client.from as jest.Mock).mock.results[1].value as { update: jest.Mock }).update.mock.calls[0][0] as Record<string, unknown>;

  it('writes the reviewer\'s results in the same update that approves the document', async () => {
    const { service, client } = buildService(chainFor(pendingDoc()));
    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'INFILTRATE', genexpertResult: 'DETECTED' });
    expect(updatePayload(client)).toMatchObject({
      review_status: 'APPROVED', cxr_result: 'INFILTRATE', genexpert_result: 'DETECTED', titer_result: 'NOT_APPLICABLE',
    });
  });

  it('refuses to approve an annual physical exam with no result recorded, and changes nothing', async () => {
    const { service, calls, signaturesService, eventClassifierService } = buildService(chainFor(pendingDoc()));
    await expect(service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1' })).rejects.toThrow(/at least one result/);
    expect(calls).toEqual(['documents']); // never reached the approving update
    expect(signaturesService.assertOwnedByAdmin).not.toHaveBeenCalled();
    expect(eventClassifierService.classify).not.toHaveBeenCalled();
  });

  it('refuses to approve a Hep B titer without the titer result, or with a chest X-ray result', async () => {
    const titerDoc = pendingDoc({ doc_type: 'HEPB_TITER' });
    const a = buildService(chainFor(titerDoc));
    await expect(a.service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1' })).rejects.toThrow(/titer result/);
    const b = buildService(chainFor(titerDoc));
    await expect(b.service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', titerResult: 'REACTIVE', cxrResult: 'CLEARED' })).rejects.toThrow(/does not apply/);
  });

  it('a pre-filled entry the reviewer confirmed adds nothing to the notes', async () => {
    const { service, client } = buildService(chainFor(pendingDoc({ cxr_result: 'CLEARED' })));
    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED' });
    expect(updatePayload(client).review_notes).toBeNull();
  });

  it('a pre-filled entry the reviewer corrected is noted next to their own findings, never silently overwritten', async () => {
    const { service, client } = buildService(chainFor(pendingDoc({ cxr_result: 'INFILTRATE' })));
    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED', notes: 'Lungs clear on the film.' });
    const payload = updatePayload(client);
    expect(payload.cxr_result).toBe('CLEARED');
    expect(payload.review_notes).toBe('Lungs clear on the film.\nResult corrected at review (staff entered: Chest X-ray infiltrate -> cleared).');
  });

  it('the event classifier runs after the results are stored, so a clinical alert reads the reviewer\'s value', async () => {
    const order: string[] = [];
    const built = buildService([
      { data: pendingDoc({ compliance_record_id: 'record-1' }), error: null }, // find document
      { data: null, error: null }, // update documents (results + APPROVED)
      { data: null, error: null }, // update compliance_records.approved_document_id
      { data: { id: 'record-1' }, error: null }, // re-select the record
    ]);
    const origFrom = built.client.from as jest.Mock;
    const wrapped = jest.fn((table: string) => {
      const chain = origFrom(table) as { update: jest.Mock };
      const origUpdate = chain.update;
      chain.update = jest.fn((payload: Record<string, unknown>) => { order.push(`update:${table}:${payload.cxr_result ?? '-'}`); return origUpdate(payload); });
      return chain;
    });
    (built.client as unknown as { from: unknown }).from = wrapped;
    (built.eventClassifierService.classify as jest.Mock).mockImplementation(async () => { order.push('classify'); });

    await built.service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'INFILTRATE' });

    expect(order[0]).toBe('update:documents:INFILTRATE');
    expect(order[order.length - 1]).toBe('classify');
  });

  it('rejecting ignores any result values: a rejection records no reading', async () => {
    const { service, client } = buildService(chainFor(pendingDoc()));
    await service.review(ADMIN, 'doc-1', { action: 'reject', reason: 'Blurry scan.', cxrResult: 'INFILTRATE' });
    const payload = updatePayload(client);
    expect(payload).toMatchObject({ review_status: 'REJECTED', rejection_reason: 'Blurry scan.' });
    expect(payload).not.toHaveProperty('cxr_result');
  });
});

describe('DocumentsService.getReviewQueue — carries the due date through', () => {
  const ADMIN: EmployeeContext = { ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' };
  const base = {
    doc_type: 'APE', cxr_result: 'CLEARED', genexpert_result: 'NOT_APPLICABLE', titer_result: 'NOT_APPLICABLE', title: null, facility_name: null, notes: null,
    exam_date: '2026-06-15', uploaded_at: '2026-06-15T00:00:00Z',
    employees: { id: EMPLOYEE.id, employee_id: EMPLOYEE.employeeId, full_name: EMPLOYEE.fullName, job_title: null, department_id: EMPLOYEE.departmentId, departments: { name: 'Nursing', code: 'NUR' } },
  };

  it('maps the compliance record\'s due date (object or array form), and null for a Hep B Titer with no record', async () => {
    const { service } = buildService([
      { data: [
        { ...base, id: 'a', compliance_records: { due_date: '2026-09-03' } },
        { ...base, id: 'b', compliance_records: [{ due_date: '2026-09-02' }] },
        { ...base, id: 'c', doc_type: 'HEPB_TITER', compliance_records: null },
      ], error: null },
    ]);
    const rows = await service.getReviewQueue(ADMIN);
    expect(rows.map((r) => r.dueDate)).toEqual(['2026-09-03', '2026-09-02', null]);
  });
});

describe('DocumentsService.getFileUrl — a short-lived link to view an uploaded file', () => {
  const OWNER_DOC = { id: 'doc-1', employee_id: EMPLOYEE.id, storage_path: `${EMPLOYEE.id}/file.pdf`, file_type: 'application/pdf' };

  function build(doc: unknown, ownerDept: string, currentDeptCode: string, signed: { data: { signedUrl: string } | null; error: unknown } = { data: { signedUrl: 'https://signed.example/file' }, error: null }) {
    const built = buildService([
      { data: doc, error: null }, // the document
      { data: { department_id: ownerDept }, error: null }, // its owner's department
    ]);
    const createSignedUrl = jest.fn().mockResolvedValue(signed);
    (built.client as unknown as { storage: unknown }).storage = { from: jest.fn(() => ({ createSignedUrl })) };
    return { ...built, createSignedUrl };
  }

  it('an admin gets a 5-minute signed link and the stored file type', async () => {
    const { service, createSignedUrl } = build(OWNER_DOC, 'dept-1', 'ADMIN');
    const result = await service.getFileUrl({ ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' }, 'doc-1');
    expect(result).toEqual({ url: 'https://signed.example/file', fileType: 'application/pdf', expiresInSeconds: 300 });
    expect(createSignedUrl).toHaveBeenCalledWith(OWNER_DOC.storage_path, 300);
  });

  it('the document\'s own owner can view it', async () => {
    const { service } = build(OWNER_DOC, 'dept-1', 'NUR');
    await expect(service.getFileUrl(EMPLOYEE, 'doc-1')).resolves.toMatchObject({ url: 'https://signed.example/file' });
  });

  it('another STAFF member cannot, and no link is ever created for them', async () => {
    const { service, createSignedUrl } = build(OWNER_DOC, 'dept-1', 'NUR');
    await expect(service.getFileUrl({ ...EMPLOYEE, id: 'someone-else' }, 'doc-1')).rejects.toMatchObject({ status: 403 });
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('a unit head can view their own department\'s documents but not another department\'s', async () => {
    const head = { ...EMPLOYEE, id: 'head-1', role: 'UNIT_HEAD' as const, departmentId: 'dept-1' };
    await expect(build(OWNER_DOC, 'dept-1', 'NUR').service.getFileUrl(head, 'doc-1')).resolves.toBeDefined();
    await expect(build(OWNER_DOC, 'dept-2', 'NUR').service.getFileUrl(head, 'doc-1')).rejects.toMatchObject({ status: 403 });
  });

  it('404s for an unknown document, and when the stored file cannot be signed', async () => {
    await expect(build(null, 'dept-1', 'ADMIN').service.getFileUrl({ ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' }, 'nope')).rejects.toMatchObject({ status: 404 });
    const missing = build(OWNER_DOC, 'dept-1', 'ADMIN', { data: null, error: { message: 'Object not found' } });
    await expect(missing.service.getFileUrl({ ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' }, 'doc-1')).rejects.toMatchObject({ status: 404 });
  });
});

describe('DocumentsService.review — the person is told when their Hep B titer is approved', () => {
  const ADMIN: EmployeeContext = { ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' };
  const titerChain = () => [
    { data: pendingDoc({ doc_type: 'HEPB_TITER' }), error: null }, // find document
    { data: null, error: null }, // update review_status -> APPROVED
  ];

  it.each(['REACTIVE', 'NON_REACTIVE'] as const)('approving a titer read as %s asks the engine to tell the person, with the reviewer\'s reading', async (titerResult) => {
    const { service, eventClassifierService } = buildService(titerChain());

    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', titerResult });

    expect(eventClassifierService.classifyHepBTiterApproved).toHaveBeenCalledTimes(1);
    expect(eventClassifierService.classifyHepBTiterApproved).toHaveBeenCalledWith('doc-1', EMPLOYEE.id, titerResult);
  });

  it('uses the reading the reviewer recorded, not the one the staff member pre-filled at upload', async () => {
    const { service, eventClassifierService } = buildService([
      { data: pendingDoc({ doc_type: 'HEPB_TITER', titer_result: 'REACTIVE' }), error: null },
      { data: null, error: null },
    ]);

    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', titerResult: 'NON_REACTIVE' });

    expect(eventClassifierService.classifyHepBTiterApproved).toHaveBeenCalledWith('doc-1', EMPLOYEE.id, 'NON_REACTIVE');
  });

  it('an exam approval sends no titer notice', async () => {
    const { service, eventClassifierService } = buildService([
      { data: pendingDoc({ compliance_record_id: 'record-9' }), error: null },
      { data: null, error: null },
      { data: null, error: null },
      { data: null, error: null },
    ]);

    await service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', cxrResult: 'CLEARED' });

    expect(eventClassifierService.classifyHepBTiterApproved).not.toHaveBeenCalled();
  });

  it('a rejected titer sends no approval notice (it gets the rejection notice instead)', async () => {
    const { service, eventClassifierService } = buildService([
      { data: pendingDoc({ doc_type: 'HEPB_TITER' }), error: null },
      { data: null, error: null },
    ]);

    await service.review(ADMIN, 'doc-1', { action: 'reject', reason: 'Blurry scan.' });

    expect(eventClassifierService.classifyHepBTiterApproved).not.toHaveBeenCalled();
    expect(eventClassifierService.classifyDocumentRejected).toHaveBeenCalledTimes(1);
  });

  it('tells nobody when the approval itself could not be saved', async () => {
    const { service, eventClassifierService } = buildService([
      { data: pendingDoc({ doc_type: 'HEPB_TITER' }), error: null },
      { data: null, error: { message: 'database is down' } },
    ]);

    await expect(service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', titerResult: 'REACTIVE' })).rejects.toBeInstanceOf(BadRequestException);

    expect(eventClassifierService.classifyHepBTiterApproved).not.toHaveBeenCalled();
  });

  it('a failure while telling the person is logged and does not undo or fail the approval', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, eventClassifierService } = buildService(titerChain());
    (eventClassifierService.classifyHepBTiterApproved as jest.Mock).mockRejectedValueOnce(new Error('email provider down'));

    await expect(service.review(ADMIN, 'doc-1', { action: 'approve', signatureId: 'sig-1', titerResult: 'NON_REACTIVE' })).resolves.toMatchObject({ message: 'Document approved.' });

    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError.mock.calls[0][0]).toContain('doc-1');
    logError.mockRestore();
  });
});

describe('DocumentsService.upload: immunization certificates', () => {
  const file = { buffer: PDF_BUFFER, size: PDF_BUFFER.length } as Express.Multer.File;

  it('stores the category, no result and no compliance record, and never looks up the exam cycle', async () => {
    const row = { ...EXISTING_ROW, id: 'doc-imm-1', doc_type: 'IMMUNIZATION' };
    const { service, calls, client, complianceRecordService } = buildService([{ data: row, error: null }]);

    // A result sent by an older client is not kept for a certificate: it has none.
    const result = await service.upload(EMPLOYEE, file, { category: 'IMMUNIZATION', examDate: '2026-06-15', cxrResult: 'INFILTRATE', titerResult: 'REACTIVE' });

    expect(result).toMatchObject({ id: 'doc-imm-1', docType: 'IMMUNIZATION' });
    expect(calls).toEqual(['documents']);
    expect(complianceRecordService.getCurrentCycleRecordId).not.toHaveBeenCalled();
    const insertArg = client.from.mock.results[0].value.insert.mock.calls[0][0];
    expect(insertArg).toMatchObject({
      doc_type: 'IMMUNIZATION',
      compliance_record_id: null,
      cxr_result: 'NOT_APPLICABLE',
      genexpert_result: 'NOT_APPLICABLE',
      titer_result: 'NOT_APPLICABLE',
      exam_date: '2026-06-15',
      review_status: 'PENDING',
    });
  });

  it('refuses a date the dose could not have been given on, in words about the dose, before touching the database', async () => {
    const { service, calls } = buildService([]);

    await expect(service.upload(EMPLOYEE, file, { category: 'IMMUNIZATION', examDate: '2999-01-01' })).rejects.toThrow(/date the dose was given cannot be in the future/);
    expect(calls).toEqual([]);
  });
});

describe('DocumentsService.review: approving an immunization certificate records the dose', () => {
  const ADMIN: EmployeeContext = { ...EMPLOYEE, id: 'admin-1', role: 'ADMIN' };
  const certificate = (over: Record<string, unknown> = {}) => pendingDoc({ doc_type: 'IMMUNIZATION', ...over });
  const chain = () => [
    { data: certificate(), error: null }, // find document
    { data: null, error: null }, // update review_status -> APPROVED
  ];
  const approve = { action: 'approve' as const, signatureId: 'sig-1', vaccineType: '  Influenza ', dose: 1, administeredDate: '2026-11-20', nextDueDate: '2027-11-20', quarter: 'Q4' as const };

  it('writes the dose for the right person and document, trimmed, and approves the document with no test result', async () => {
    const { service, client, immunizationsService } = buildService(chain());

    await expect(service.review(ADMIN, 'doc-1', approve)).resolves.toMatchObject({ message: 'Document approved.' });

    expect(immunizationsService.createFromDocument).toHaveBeenCalledTimes(1);
    expect(immunizationsService.createFromDocument).toHaveBeenCalledWith(EMPLOYEE.id, 'doc-1', {
      vaccine_type: 'Influenza',
      dose: 1,
      administered_date: '2026-11-20',
      next_due_date: '2027-11-20',
      quarter: 'Q4',
    });
    const payload = ((client.from as jest.Mock).mock.results[1].value as { update: jest.Mock }).update.mock.calls[0][0] as Record<string, unknown>;
    expect(payload).toMatchObject({ review_status: 'APPROVED', cxr_result: 'NOT_APPLICABLE', genexpert_result: 'NOT_APPLICABLE', titer_result: 'NOT_APPLICABLE' });
  });

  it('records the dose BEFORE the document is marked approved, so a failure never leaves an approved certificate with no dose', async () => {
    const order: string[] = [];
    const built = buildService(chain());
    const origFrom = built.client.from as jest.Mock;
    (built.client as unknown as { from: unknown }).from = jest.fn((table: string) => {
      const query = origFrom(table) as { update: jest.Mock };
      const origUpdate = query.update;
      query.update = jest.fn((payload: Record<string, unknown>) => {
        order.push(`update:${table}:${String(payload.review_status)}`);
        return origUpdate(payload);
      });
      return query;
    });
    (built.immunizationsService.createFromDocument as jest.Mock).mockImplementation(async () => {
      order.push('dose');
      return { id: 'dose-1', created: true };
    });

    await built.service.review(ADMIN, 'doc-1', approve);

    expect(order).toEqual(['dose', 'update:documents:APPROVED']);
  });

  it('tells the person, with the vaccine and dose the reviewer recorded, and does not run the exam checks', async () => {
    const { service, eventClassifierService, calls } = buildService(chain());

    // A dose that is not 1: a break that always told the person "dose 1" passed when every approval in this file was dose 1.
    await service.review(ADMIN, 'doc-1', { ...approve, dose: 3 });

    expect(eventClassifierService.classifyImmunizationApproved).toHaveBeenCalledTimes(1);
    expect(eventClassifierService.classifyImmunizationApproved).toHaveBeenCalledWith('doc-1', EMPLOYEE.id, 'Influenza', 3);
    expect(eventClassifierService.classify).not.toHaveBeenCalled();
    expect(eventClassifierService.classifyHepBTiterApproved).not.toHaveBeenCalled();
    expect(calls).toEqual(['documents', 'documents']); // never compliance_records
  });

  it.each([
    ['no vaccine', { vaccineType: undefined }, /Record the vaccine/],
    ['no dose number', { dose: undefined }, /dose number/],
    ['no date', { administeredDate: undefined }, /date the dose was given/],
    ['a date in the future', { administeredDate: '2999-01-01' }, /cannot be in the future/],
    ['a test result', { cxrResult: 'CLEARED' as const }, /does not apply to an immunization certificate/],
  ])('refuses to approve with %s, and changes nothing', async (_name, over, message) => {
    const { service, calls, immunizationsService, eventClassifierService } = buildService(chain());

    await expect(service.review(ADMIN, 'doc-1', { ...approve, ...over })).rejects.toThrow(message);

    expect(calls).toEqual(['documents']); // only the lookup: the document is still pending
    expect(immunizationsService.createFromDocument).not.toHaveBeenCalled();
    expect(eventClassifierService.classifyImmunizationApproved).not.toHaveBeenCalled();
  });

  it.each(['APE', 'HEPB_TITER'])('refuses a vaccine and dose on a %s document instead of ignoring them', async (docType) => {
    const { service, calls, immunizationsService } = buildService([{ data: pendingDoc({ doc_type: docType }), error: null }]);

    await expect(service.review(ADMIN, 'doc-1', { ...approve, cxrResult: 'CLEARED', titerResult: undefined })).rejects.toBeInstanceOf(BadRequestException);

    expect(calls).toEqual(['documents']);
    expect(immunizationsService.createFromDocument).not.toHaveBeenCalled();
  });

  it('a dose that cannot be saved leaves the document pending and tells nobody', async () => {
    const { service, calls, immunizationsService, eventClassifierService } = buildService(chain());
    (immunizationsService.createFromDocument as jest.Mock).mockRejectedValueOnce(new BadRequestException('database is down'));

    await expect(service.review(ADMIN, 'doc-1', approve)).rejects.toThrow('database is down');

    expect(calls).toEqual(['documents']); // never reached the approving update
    expect(eventClassifierService.classifyImmunizationApproved).not.toHaveBeenCalled();
  });

  it('an approval that cannot be saved takes the dose it just wrote back out, and tells nobody', async () => {
    const { service, immunizationsService, eventClassifierService } = buildService([
      { data: certificate(), error: null },
      { data: null, error: { message: 'database is down' } },
    ]);

    await expect(service.review(ADMIN, 'doc-1', approve)).rejects.toThrow('database is down');

    expect(immunizationsService.removeFromDocument).toHaveBeenCalledWith('doc-1');
    expect(eventClassifierService.classifyImmunizationApproved).not.toHaveBeenCalled();
  });

  it('does not take back a dose that an earlier attempt wrote (a retry only takes back what it added itself)', async () => {
    const { service, immunizationsService } = buildService([
      { data: certificate(), error: null },
      { data: null, error: { message: 'database is down' } },
    ]);
    (immunizationsService.createFromDocument as jest.Mock).mockResolvedValueOnce({ id: 'dose-0', created: false });

    await expect(service.review(ADMIN, 'doc-1', approve)).rejects.toThrow('database is down');

    expect(immunizationsService.removeFromDocument).not.toHaveBeenCalled();
  });

  it('if even the take-back fails it is logged and the original error is still the one raised', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, immunizationsService } = buildService([
      { data: certificate(), error: null },
      { data: null, error: { message: 'database is down' } },
    ]);
    (immunizationsService.removeFromDocument as jest.Mock).mockRejectedValueOnce(new Error('still down'));

    await expect(service.review(ADMIN, 'doc-1', approve)).rejects.toThrow('database is down');

    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError.mock.calls[0][0]).toContain('doc-1');
    logError.mockRestore();
  });

  it('a failure while telling the person is logged and does not undo or fail the approval', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, eventClassifierService, immunizationsService } = buildService(chain());
    (eventClassifierService.classifyImmunizationApproved as jest.Mock).mockRejectedValueOnce(new Error('notification table down'));

    await expect(service.review(ADMIN, 'doc-1', approve)).resolves.toMatchObject({ message: 'Document approved.' });

    expect(logError).toHaveBeenCalledTimes(1);
    expect(immunizationsService.removeFromDocument).not.toHaveBeenCalled();
    logError.mockRestore();
  });

  it('rejecting a certificate records no dose and sends the rejection notice, not the approval notice', async () => {
    const { service, immunizationsService, eventClassifierService } = buildService(chain());

    await service.review(ADMIN, 'doc-1', { action: 'reject', reason: 'The card is cut off.', vaccineType: 'Influenza', dose: 1, administeredDate: '2026-11-20' });

    expect(immunizationsService.createFromDocument).not.toHaveBeenCalled();
    expect(eventClassifierService.classifyDocumentRejected).toHaveBeenCalledWith('doc-1', EMPLOYEE.id, 'The card is cut off.');
    expect(eventClassifierService.classifyImmunizationApproved).not.toHaveBeenCalled();
  });
});

describe('DocumentsService.getReviewQueue: an owner with no department', () => {
  it('is not shown to a unit head, whose department is not theirs', async () => {
    const head: EmployeeContext = { ...EMPLOYEE, id: 'head-1', role: 'UNIT_HEAD' };
    const { service } = buildService([
      {
        data: [{ id: 'doc-1', doc_type: 'APE', uploaded_at: '2026-06-15T00:00:00Z', employees: { id: 'admin-1', department_id: null } }],
        error: null,
      },
    ]);

    expect(await service.getReviewQueue(head)).toEqual([]);
  });
});
