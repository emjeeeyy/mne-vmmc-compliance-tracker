import { randomUUID } from 'crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { SupabaseService } from '../supabase/supabase.service';
import { EmployeeContext } from '../auth/types/role';
import { EventClassifierService } from '../monitoring/event-classifier.service';
import { ComplianceRecordRow } from '../monitoring/types';
import { SignaturesService } from '../signatures/signatures.service';
import { assertDocumentAccess } from '../common/assert-access';
import { ImmunizationsService } from '../tracking/immunizations.service';
import { ReviewDocumentDto } from './dto/review-document.dto';
import { UploadDocumentDto } from './dto/upload-document.dto';
import { assertExamDateNotInFuture } from './exam-date';
import { ALLOWED_MIME_TYPES, detectFileType } from './file-type';
import { assertDoseDateNotInFuture, resolveReviewDose } from './review-dose';
import { describeResultCorrections, resolveReviewResults } from './review-results';
import { rejectionsToSendAgain } from './send-again';

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const BUCKET = 'documents';
const FILE_URL_TTL_SECONDS = 300;

const DOCUMENT_COLUMNS =
  'id, doc_type, cxr_result, genexpert_result, titer_result, title, facility_name, notes, exam_date, review_status, file_type, file_size_bytes, uploaded_at';

interface MyDocumentRow {
  id: string;
  doc_type: string;
  cxr_result: string;
  genexpert_result: string;
  titer_result: string;
  title: string | null;
  facility_name: string | null;
  notes: string | null;
  exam_date: string | null;
  review_status: string;
  file_type: string;
  file_size_bytes: number;
  uploaded_at: string;
  compliance_record_id: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  review_notes: string | null;
  reviewer: { full_name: string } | { full_name: string }[] | null;
}

interface ReviewQueueDepartment {
  name: string;
  code: string;
}

interface ReviewQueueEmployee {
  id: string;
  employee_id: string;
  full_name: string;
  job_title: string | null;
  department_id: string;
  departments: ReviewQueueDepartment | ReviewQueueDepartment[];
}

interface ReviewQueueRow {
  id: string;
  doc_type: string;
  cxr_result: string;
  genexpert_result: string;
  titer_result: string;
  title: string | null;
  facility_name: string | null;
  notes: string | null;
  exam_date: string | null;
  uploaded_at: string;
  employees: ReviewQueueEmployee | ReviewQueueEmployee[];
  compliance_records: { due_date: string } | { due_date: string }[] | null;
}

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly complianceRecordService: ComplianceRecordService,
    private readonly signaturesService: SignaturesService,
    private readonly eventClassifierService: EventClassifierService,
    private readonly immunizationsService: ImmunizationsService,
  ) {}

  async upload(
    employee: EmployeeContext,
    file: Express.Multer.File | undefined,
    dto: UploadDocumentDto,
    idempotencyKey?: string,
  ) {
    if (!file) throw new BadRequestException('No file uploaded.');
    if (file.size > MAX_FILE_SIZE_BYTES) throw new BadRequestException('File exceeds the 5MB limit.');
    // No result is required (or expected) from the staff member any more: the reviewer reads the file and records the
    // result when approving (see review()). The three optional result fields are still accepted so an older client
    // that sends them keeps working; whatever arrives is stored only as a pre-fill for the reviewer to confirm or
    // correct, and a result only counts once a reviewer has approved it.

    const detectedType = detectFileType(file.buffer);
    if (!detectedType) throw new BadRequestException('File must be a PDF, PNG, or JPEG.');
    // For an immunization certificate the date is the day the dose was given: the same "not in the future" rule, worded for a dose.
    if (dto.category === 'IMMUNIZATION') assertDoseDateNotInFuture(dto.examDate);
    else assertExamDateNotInFuture(dto.examDate);

    const client = this.supabaseService.getClient();

    if (idempotencyKey) {
      const { data: existing } = await client
        .from('documents')
        .select(DOCUMENT_COLUMNS)
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();
      if (existing) return this.toResponse(existing);
    }

    // Only APE participates in the birthday-cycle SLA machinery — a Hep B Titer is one-time,
    // and an immunization certificate is tracked by its doses (the `immunizations` table), neither with a
    // compliance_record linkage or any M&E engine involvement. Must stay
    // conditional: review()'s compliance_records mutation below is gated purely on this being
    // non-null, so an unconditional lookup here would silently attach every Hep B Titer upload
    // to the employee's real APE cycle and let its approval clobber that cycle's clearance.
    const complianceRecordId =
      dto.category === 'APE' ? await this.complianceRecordService.getCurrentCycleRecordId(employee.id) : null;

    const storagePath = `${employee.id}/${randomUUID()}.${detectedType}`;
    const { error: uploadError } = await client.storage
      .from(BUCKET)
      .upload(storagePath, file.buffer, { contentType: ALLOWED_MIME_TYPES[detectedType], upsert: false });
    if (uploadError) throw new BadRequestException(uploadError.message);

    const { data, error } = await client
      .from('documents')
      .insert({
        employee_id: employee.id,
        compliance_record_id: complianceRecordId,
        idempotency_key: idempotencyKey ?? null,
        storage_path: storagePath,
        file_type: ALLOWED_MIME_TYPES[detectedType],
        file_size_bytes: file.size,
        doc_type: dto.category,
        // Only the results that belong to the category are kept as the pre-fill.
        cxr_result: dto.category === 'APE' ? (dto.cxrResult ?? 'NOT_APPLICABLE') : 'NOT_APPLICABLE',
        genexpert_result: dto.category === 'APE' ? (dto.genexpertResult ?? 'NOT_APPLICABLE') : 'NOT_APPLICABLE',
        titer_result: dto.category === 'HEPB_TITER' ? (dto.titerResult ?? 'NOT_APPLICABLE') : 'NOT_APPLICABLE',
        title: dto.title ?? null,
        facility_name: dto.facilityName ?? null,
        notes: dto.notes ?? null,
        exam_date: dto.examDate,
        review_status: 'PENDING',
      })
      .select(DOCUMENT_COLUMNS)
      .single();

    if (error) {
      // Unique violation on idempotency_key — a concurrent retry beat us to it; return that row instead.
      if (error.code === '23505' && idempotencyKey) {
        const { data: existing } = await client
          .from('documents')
          .select(DOCUMENT_COLUMNS)
          .eq('idempotency_key', idempotencyKey)
          .single();
        if (existing) return this.toResponse(existing);
      }
      throw new BadRequestException(error.message);
    }

    return this.toResponse(data);
  }

  /** A short-lived signed link to view one uploaded file, for the Document Verification preview. */
  async getFileUrl(currentUser: EmployeeContext, documentId: string) {
    const client = this.supabaseService.getClient();
    const { data: document } = await client
      .from('documents')
      .select('id, employee_id, storage_path, file_type')
      .eq('id', documentId)
      .maybeSingle<{ id: string; employee_id: string; storage_path: string; file_type: string }>();
    if (!document) throw new NotFoundException('Document not found.');

    const { data: owner } = await client.from('employees').select('department_id').eq('id', document.employee_id).maybeSingle();
    assertDocumentAccess(currentUser, owner?.department_id ?? '', document.employee_id);

    const { data: signed, error } = await client.storage.from(BUCKET).createSignedUrl(document.storage_path, FILE_URL_TTL_SECONDS);
    if (error || !signed?.signedUrl) throw new NotFoundException('The file for this document could not be found.');
    return { url: signed.signedUrl, fileType: document.file_type, expiresInSeconds: FILE_URL_TTL_SECONDS };
  }

  /** The owner's own history, so it also carries who reviewed each document and why it was rejected —
   * the "My Clearance & Logs" table's Verified By column and the reason a rejected upload needs redoing.
   * `sendAgain` is true on the one rejection per category that is still owed (see `rejectionsToSendAgain`); an older
   * rejection, or one a newer upload already answered, is history and the screen shows it quietly. */
  async listMine(employee: EmployeeContext) {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('documents')
      .select(
        `${DOCUMENT_COLUMNS}, compliance_record_id, reviewed_at, rejection_reason, review_notes,
         reviewer:employees!documents_reviewed_by_fkey ( full_name )`,
      )
      .eq('employee_id', employee.id)
      .order('uploaded_at', { ascending: false })
      .returns<MyDocumentRow[]>();
    if (error) throw new BadRequestException(error.message);
    const rows = data ?? [];
    const owed = rejectionsToSendAgain(rows);
    return rows.map((row) => {
      const reviewer = Array.isArray(row.reviewer) ? row.reviewer[0] : row.reviewer;
      return {
        ...this.toResponse(row),
        reviewedBy: reviewer?.full_name ?? null,
        reviewedAt: row.reviewed_at,
        rejectionReason: row.rejection_reason,
        reviewNotes: row.review_notes,
        sendAgain: owed.has(row.id),
      };
    });
  }

  async getReviewQueue(currentUser: EmployeeContext) {
    const client = this.supabaseService.getClient();

    const { data, error } = await client
      .from('documents')
      .select(
        `id, doc_type, cxr_result, genexpert_result, titer_result, title, facility_name, notes, exam_date, uploaded_at,
         compliance_records!documents_compliance_record_id_fkey ( due_date ),
         employees!documents_employee_id_fkey ( id, employee_id, full_name, job_title, department_id,
           departments!employees_department_id_fkey ( name, code ) )`,
      )
      .eq('review_status', 'PENDING')
      .order('uploaded_at', { ascending: true })
      .returns<ReviewQueueRow[]>();
    if (error) throw new BadRequestException(error.message);

    return (data ?? [])
      .filter((row) => {
        const employee = Array.isArray(row.employees) ? row.employees[0] : row.employees;
        try {
          assertDocumentAccess(
            currentUser,
            // An owner with no department (an administrator) is in no unit head's section, so no fallback to the viewer's.
            employee ? employee.department_id : currentUser.departmentId,
            employee?.id ?? currentUser.id,
          );
          return true;
        } catch {
          return false;
        }
      })
      .map((row) => {
        const employee = Array.isArray(row.employees) ? row.employees[0] : row.employees;
        let department: ReviewQueueDepartment | undefined;
        if (employee) department = Array.isArray(employee.departments) ? employee.departments[0] : employee.departments;
        return {
          id: row.id,
          docType: row.doc_type,
          cxrResult: row.cxr_result,
          genexpertResult: row.genexpert_result,
          titerResult: row.titer_result,
          title: row.title,
          facilityName: row.facility_name,
          notes: row.notes,
          examDate: row.exam_date,
          uploadedAt: row.uploaded_at,
          // Only APE documents hang off a compliance cycle, so a Hep B Titer has no due date.
          dueDate: (Array.isArray(row.compliance_records) ? row.compliance_records[0] : row.compliance_records)?.due_date ?? null,
          employee: {
            id: employee?.id,
            employeeId: employee?.employee_id,
            fullName: employee?.full_name,
            jobTitle: employee?.job_title,
            department: department?.name,
          },
        };
      });
  }

  async review(currentUser: EmployeeContext, documentId: string, dto: ReviewDocumentDto) {
    // Clearing someone is a signed sign-off by an administrator (the ADMIN role): the reviewer reads the file, records
    // the X-ray / GeneXpert / titer result and signs. A unit head only has department oversight, and could never
    // approve anyway (the signature endpoints are ADMIN-only), so the old "unit head of the same department" path was
    // a half-feature that only let them reject by API. The controller already restricts this route to ADMIN; this is
    // the same rule one layer down, checked first so a refused caller learns nothing about whether a document exists.
    if (currentUser.role !== 'ADMIN') {
      throw new ForbiddenException('Only the TB DOTS administrator can review documents.');
    }

    const client = this.supabaseService.getClient();

    const { data: document, error: findError } = await client
      .from('documents')
      .select('id, employee_id, compliance_record_id, review_status, doc_type, cxr_result, genexpert_result, titer_result')
      .eq('id', documentId)
      .maybeSingle();
    if (findError) throw new BadRequestException(findError.message);
    if (!document) throw new NotFoundException('Document not found.');
    // Nobody signs off their own result: the reviewer must be someone else. (Administrators are not screened, so this should
    // never be reachable from the screens; it is a guard for the API.)
    if (document.employee_id === currentUser.id) {
      throw new ForbiddenException('You cannot review a document you uploaded yourself.');
    }
    if (document.review_status !== 'PENDING') {
      throw new BadRequestException('This document has already been reviewed.');
    }

    if (dto.action === 'reject') {
      if (!dto.reason) throw new BadRequestException('A reason is required to reject a document.');
      const { error } = await client
        .from('documents')
        .update({
          review_status: 'REJECTED',
          reviewed_by: currentUser.id,
          reviewed_at: new Date().toISOString(),
          rejection_reason: dto.reason,
        })
        .eq('id', documentId);
      if (error) throw new BadRequestException(error.message);
      await this.eventClassifierService.classifyDocumentRejected(documentId, document.employee_id, dto.reason);
      return { message: 'Document rejected.' };
    }

    // Approve
    if (!dto.signatureId) throw new BadRequestException('A signatureId is required to approve a document.');
    // The reviewer's reading of the file is what gets recorded. It is written in the same update that approves the
    // document, so the event classifier below (which reads the approved document's results to decide whether to
    // raise a clinical alert) always sees the reviewer's values and never an unchecked self-report.
    const results = resolveReviewResults(document.doc_type, dto);
    // For an immunization certificate, the vaccine and dose the reviewer read from it (null for every other kind). Checked here,
    // before anything is written, so a missing or impossible dose stops the approval with nothing changed.
    const dose = resolveReviewDose(document.doc_type, dto);
    await this.signaturesService.assertOwnedByAdmin(dto.signatureId, currentUser.id);

    // A pre-filled entry (older uploads) that the reviewer changed is noted rather than silently overwritten.
    const correction = describeResultCorrections(
      {
        cxr_result: document.cxr_result ?? 'NOT_APPLICABLE',
        genexpert_result: document.genexpert_result ?? 'NOT_APPLICABLE',
        titer_result: document.titer_result ?? 'NOT_APPLICABLE',
      },
      results,
    );
    const reviewNotes = [dto.notes?.trim(), correction].filter(Boolean).join('\n') || null;

    // The dose goes in BEFORE the document is marked approved, so a failure here leaves the document still pending (a retry
    // is allowed) and never an approved certificate with no dose behind it. If saving the approval then fails, the dose is
    // taken back out. A retry after a half-finished first attempt finds the first dose (one document, one dose) instead of
    // adding another.
    const recordedDose = dose ? await this.immunizationsService.createFromDocument(document.employee_id, documentId, dose) : null;

    const { error: updateError } = await client
      .from('documents')
      .update({
        review_status: 'APPROVED',
        reviewed_by: currentUser.id,
        reviewed_at: new Date().toISOString(),
        signature_id: dto.signatureId,
        review_notes: reviewNotes,
        ...results,
      })
      .eq('id', documentId);
    if (updateError) {
      if (recordedDose?.created) await this.takeBackDose(documentId, document.employee_id);
      throw new BadRequestException(updateError.message);
    }

    // A Hep B titer is not tied to a compliance record, so nothing below would ever tell the person it was approved.
    if (document.doc_type === 'HEPB_TITER') {
      await this.tellAboutTiterApproval(documentId, document.employee_id, results.titer_result);
    }

    // The same gap, for an immunization certificate: nothing below would ever tell the person it was approved.
    if (dose) await this.tellAboutImmunizationApproval(documentId, document.employee_id, dose.vaccine_type, dose.dose);

    // An exam (APE) uploaded before its person had a compliance record for the year has no link to one, and its approval
    // used to change nothing, silently. Link it now (the record is created if it is still missing). A Hep B titer is
    // deliberately never linked (see upload()).
    let complianceRecordId: string | null = document.compliance_record_id;
    if (!complianceRecordId && document.doc_type === 'APE') {
      complianceRecordId = await this.complianceRecordService.getCurrentCycleRecordId(document.employee_id);
      if (complianceRecordId) {
        await client.from('documents').update({ compliance_record_id: complianceRecordId }).eq('id', documentId);
      }
    }

    if (complianceRecordId) {
      await client
        .from('compliance_records')
        .update({ approved_document_id: documentId })
        .eq('id', complianceRecordId);

      const { data: record } = await client
        .from('compliance_records')
        .select('id, employee_id, cycle_year, birthday_date, window_open_date, due_date, status, clinical_status')
        .eq('id', complianceRecordId)
        .maybeSingle<ComplianceRecordRow>();

      if (record) {
        // The approval is already saved. If this follow-up check fails, the nightly scan runs the same check again.
        try {
          await this.eventClassifierService.classify(record, new Date());
        } catch (error) {
          this.logger.error(`Approved ${documentId}, but the follow-up check of record ${record.id} failed: ${String(error)}`);
        }
      }
    }

    return { message: 'Document approved.' };
  }

  /** The notice is a courtesy after the fact: the titer is already approved, so a failure here must not turn a successful
   * approval into an error (a retry would only be told the document was already reviewed). It is logged instead. */
  private async tellAboutTiterApproval(documentId: string, employeeId: string, titerResult: string) {
    try {
      await this.eventClassifierService.classifyHepBTiterApproved(documentId, employeeId, titerResult);
    } catch (error) {
      this.logger.error(`Could not tell ${employeeId} that Hep B titer ${documentId} was approved: ${String(error)}`);
    }
  }

  /** Same rule as the titer notice: a courtesy after the fact. The dose is already recorded and the document approved, so a
   * failure here is logged and never turned into an error (a retry would only be told the document was already reviewed). */
  private async tellAboutImmunizationApproval(documentId: string, employeeId: string, vaccine: string, dose: number) {
    try {
      await this.eventClassifierService.classifyImmunizationApproved(documentId, employeeId, vaccine, dose);
    } catch (error) {
      this.logger.error(`Could not tell ${employeeId} that immunization certificate ${documentId} was approved: ${String(error)}`);
    }
  }

  /** Undoes the dose written for an approval that then could not be saved. If even this fails the dose is left on file and
   * logged: the document stays pending, and the retry's own attempt finds that dose rather than adding a second. */
  private async takeBackDose(documentId: string, employeeId: string) {
    try {
      await this.immunizationsService.removeFromDocument(documentId);
    } catch (error) {
      this.logger.error(`Could not take back the dose recorded for ${employeeId} from document ${documentId}: ${String(error)}`);
    }
  }

  private toResponse(row: {
    id: string;
    doc_type: string;
    cxr_result: string;
    genexpert_result: string;
    titer_result: string;
    title: string | null;
    facility_name: string | null;
    notes: string | null;
    exam_date: string | null;
    review_status: string;
    file_type: string;
    file_size_bytes: number;
    uploaded_at: string;
  }) {
    return {
      id: row.id,
      docType: row.doc_type,
      cxrResult: row.cxr_result,
      genexpertResult: row.genexpert_result,
      titerResult: row.titer_result,
      title: row.title,
      facilityName: row.facility_name,
      notes: row.notes,
      examDate: row.exam_date,
      reviewStatus: row.review_status,
      fileType: row.file_type,
      fileSizeBytes: row.file_size_bytes,
      uploadedAt: row.uploaded_at,
    };
  }
}
