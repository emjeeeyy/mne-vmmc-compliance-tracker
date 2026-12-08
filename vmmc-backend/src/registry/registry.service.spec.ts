import { manilaYear } from '../common/manila-date';
import { createSupabaseClientMock } from '../test-utils/supabase-chain-mock';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { SupabaseService } from '../supabase/supabase.service';
import { RegistryService } from './registry.service';

const EMPLOYEE = { id: 'emp-1', employee_id: 'VMMC-21-0012', full_name: 'Dr. Roberto Santos', job_title: 'Consultant Pulmonologist', departments: { name: 'Pulmonology / TB DOTS' } };
const DOCUMENT = {
  cxr_result: 'CLEARED',
  genexpert_result: 'NOT_DETECTED',
  exam_date: '2026-09-05',
  reviewed_at: '2026-09-05T08:30:00Z',
  reviewed_by: 'admin-1',
  signature_id: 'sig-1',
};

function build(chainResults: { data: unknown; error: unknown }[], signedUrl: { data: { signedUrl: string } | null; error: unknown } = { data: { signedUrl: 'https://signed.example/sig.png' }, error: null }) {
  const { client, calls } = createSupabaseClientMock(chainResults);
  const createSignedUrl = jest.fn().mockResolvedValue(signedUrl);
  (client as unknown as { storage: unknown }).storage = { from: jest.fn(() => ({ createSignedUrl })) };
  const supabaseService = { getClient: jest.fn(() => client) } as unknown as SupabaseService;
  const complianceRecordService = { ensureCurrentCycleRecords: jest.fn().mockResolvedValue(undefined) } as unknown as ComplianceRecordService;
  return { service: new RegistryService(supabaseService, complianceRecordService), calls, createSignedUrl, client };
}

/** The record belongs to this year, whatever year the tests are run in. */
const YEAR = manilaYear();

/** Queue order follows getClearanceCertificate top to bottom: employee, records, open cases, document, reviewer, signature row. */
const clearedChain = (overrides: { record?: object; document?: object } = {}) => [
  { data: EMPLOYEE, error: null },
  { data: [{ cycle_year: YEAR, window_open_date: `${YEAR}-09-01`, status: 'COMPLIANT', clinical_status: 'COMPLIANT', due_date: '2026-09-30', approved_document_id: 'doc-1', ...overrides.record }], error: null },
  { data: [], error: null }, // no case left open on any exam
  { data: { ...DOCUMENT, ...overrides.document }, error: null },
  { data: { full_name: 'Dr. Maria Teresa Ramos', job_title: 'TB DOTS Lead' }, error: null },
  { data: { signature_path: 'admin-1/sig.png' }, error: null },
];

describe('RegistryService.getClearanceCertificate — only ever issued to someone who is actually cleared', () => {
  it('builds the certificate from the approved exam, its reviewer and their signature', async () => {
    const { service, createSignedUrl } = build(clearedChain());
    const cert = await service.getClearanceCertificate('emp-1');
    expect(cert).toEqual({
      employee: { fullName: 'Dr. Roberto Santos', employeeId: 'VMMC-21-0012', jobTitle: 'Consultant Pulmonologist', department: 'Pulmonology / TB DOTS' },
      cxrResult: 'CLEARED',
      genexpertResult: 'NOT_DETECTED',
      examDate: '2026-09-05',
      issuedAt: '2026-09-05T08:30:00Z',
      validUntil: '2027-09-30', // the next cycle's month-end deadline
      signatory: { fullName: 'Dr. Maria Teresa Ramos', jobTitle: 'TB DOTS Lead', signatureUrl: 'https://signed.example/sig.png' },
    });
    expect(createSignedUrl).toHaveBeenCalledWith('admin-1/sig.png', 900);
  });

  it('falls back to the program name, not an office, when the approving reviewer can no longer be read', async () => {
    const chain: { data: unknown; error: unknown }[] = clearedChain();
    chain[4] = { data: null, error: null }; // the reviewer's row
    const cert = await build(chain).service.getClearanceCertificate('emp-1');
    expect(cert.signatory).toMatchObject({ fullName: 'TB DOTS', jobTitle: null });
  });

  it('404s for an unknown employee', async () => {
    await expect(build([{ data: null, error: null }]).service.getClearanceCertificate('nope')).rejects.toMatchObject({ status: 404 });
  });

  it.each([
    ['not cleared this cycle', { status: 'PENDING' }],
    ['cleared but no approved document linked', { approved_document_id: null }],
  ])('409s when %s — a fit-for-duty declaration cannot be obtained for anyone else', async (_label, record) => {
    const { service } = build(clearedChain({ record }));
    await expect(service.getClearanceCertificate('emp-1')).rejects.toMatchObject({ status: 409 });
  });

  it('409s while a clinical alert is open, even though the paperwork is approved', async () => {
    const { service } = build(clearedChain({ record: { clinical_status: 'CRITICAL' } }));
    await expect(service.getClearanceCertificate('emp-1')).rejects.toMatchObject({ status: 409 });
  });

  it.each([
    ['a chest X-ray infiltrate', { cxr_result: 'INFILTRATE' }],
    ['a detected GeneXpert', { genexpert_result: 'DETECTED' }],
  ])('409s when the approved exam is positive (%s), even though the physician has cleared the person', async (_label, document) => {
    // After a Critical case is closed the record reads cleared and not critical, but the certificate would print the finding
    // beside "fit for duty". The physician's clearance is on record instead.
    const { service } = build(clearedChain({ document }));
    await expect(service.getClearanceCertificate('emp-1')).rejects.toMatchObject({ status: 409 });
  });

  it('409s when the approved exam has no reviewer on record', async () => {
    const { service } = build(clearedChain({ document: { reviewed_by: null } }));
    await expect(service.getClearanceCertificate('emp-1')).rejects.toMatchObject({ status: 409 });
  });

  it('still issues the certificate, without a signature image, when the image cannot be signed', async () => {
    const { service } = build(clearedChain(), { data: null, error: { message: 'Object not found' } });
    const cert = await service.getClearanceCertificate('emp-1');
    expect(cert.signatory).toMatchObject({ fullName: 'Dr. Maria Teresa Ramos', signatureUrl: null });
  });

  it('no signature on the approval at all -> typed signatory only', async () => {
    const { service, createSignedUrl } = build(clearedChain({ document: { signature_id: null } }).slice(0, 5));
    const cert = await service.getClearanceCertificate('emp-1');
    expect(cert.signatory.signatureUrl).toBeNull();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });
});

describe('RegistryService - administrators are not monitored for the exam or pre-employment', () => {
  // Administrators are HR: they review and sign everyone's exam, and pre-employment is a baseline for people assigned to
  // high-risk areas (common/screened.ts). Exposures are incidents that can happen to anyone, and vaccines are usually required of
  // everyone who works in the building, so those two tabs still list administrators.
  const neqOnPeopleQuery = (client: unknown) => ((client as { from: jest.Mock }).from.mock.results[0].value as { neq: jest.Mock }).neq;

  it.each([
    ['annual exam', (s: RegistryService) => s.getApe(), 5],
    ['pre-employment', (s: RegistryService) => s.getPreEmployment(), 2],
  ])('the %s tab asks for everyone except administrators', async (_name, call, answers) => {
    const { service, client } = build(Array.from({ length: answers }, () => ({ data: [], error: null })));

    await call(service);

    expect(neqOnPeopleQuery(client)).toHaveBeenCalledWith('role', 'ADMIN');
  });

  it.each([
    ['exposure (PEP)', (s: RegistryService) => s.getPep()],
    ['immunization', (s: RegistryService) => s.getImmunizations()],
  ])('the %s tab still includes administrators', async (_name, call) => {
    const { service, client } = build([{ data: [], error: null }, { data: [], error: null }]);

    await call(service);

    expect(neqOnPeopleQuery(client)).not.toHaveBeenCalled();
  });
});
