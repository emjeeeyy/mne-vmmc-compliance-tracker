import { manilaYear } from '../common/manila-date';
import { ComplianceRecordService } from '../compliance/compliance-record.service';
import { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { RegistryService } from './registry.service';

/**
 * HANDOFF row 34. The database answers at most 1,000 rows to one request and says nothing when it cuts, so a list read that
 * does not page silently leaves out whoever sits past the 1,000th row. The first logbook import will put well over 1,000
 * doses in the immunization table (about 300 people, several doses each); these tests give each registry list more rows than
 * that, with the one person who matters LAST, and check she is still there. The in-memory database cuts at 1,000 like the
 * live one (test-utils/in-memory-supabase.ts), so a read that does not page fails here.
 */
const MORE_THAN_ONE_ANSWER = 1_100;
const YEAR = manilaYear();

function build() {
  const db = new InMemoryDatabase();
  db.seed('employees', { id: 'emp-ana', employee_id: 'VMMC-26-0001', full_name: 'Ana Reyes', email: 'ana@example.test' });
  const service = new RegistryService(
    { getClient: () => db.client } as unknown as SupabaseService,
    { ensureCurrentCycleRecords: jest.fn().mockResolvedValue(undefined) } as unknown as ComplianceRecordService,
  );
  return { db, service };
}

describe('RegistryService - lists longer than the 1,000 rows the database answers at once', () => {
  it('the immunization registry still shows a person whose dose is past the 1,000th row', async () => {
    const { db, service } = build();
    for (let i = 0; i < MORE_THAN_ONE_ANSWER; i++) {
      db.seed('immunizations', { employee_id: `someone-else-${i}`, vaccine_type: 'Hepatitis B', dose: 1, administered_date: '2026-01-15', next_due_date: '2030-01-15' });
    }
    db.seed('immunizations', { employee_id: 'emp-ana', vaccine_type: 'Hepatitis B', dose: 1, administered_date: '2026-02-01', next_due_date: '2030-02-01' });

    const rows = await service.getImmunizations();

    const ana = rows.find((row) => row.employeeId === 'VMMC-26-0001');
    expect(ana?.bucket).toBe('UP_TO_DATE');
    expect(ana?.latest?.vaccineType).toBe('Hepatitis B');
  });

  it('the exam registry still shows the exam result of a person whose approved exam is past the 1,000th row', async () => {
    const { db, service } = build();
    db.seed('compliance_records', {
      employee_id: 'emp-ana',
      cycle_year: YEAR,
      window_open_date: `${YEAR}-01-01`,
      due_date: `${YEAR}-12-31`,
      status: 'COMPLIANT',
      clinical_status: 'COMPLIANT',
      approved_document_id: 'doc-ana',
    });
    for (let i = 0; i < MORE_THAN_ONE_ANSWER; i++) {
      db.seed('documents', { employee_id: `someone-else-${i}`, doc_type: 'APE', review_status: 'APPROVED', exam_date: '2026-01-10', cxr_result: 'CLEARED', genexpert_result: 'NOT_DETECTED' });
    }
    db.seed('documents', { id: 'doc-ana', employee_id: 'emp-ana', doc_type: 'APE', review_status: 'APPROVED', exam_date: '2026-02-03', cxr_result: 'CLEARED', genexpert_result: 'NOT_DETECTED' });

    const rows = await service.getApe();

    const ana = rows.find((row) => row.employeeId === 'VMMC-26-0001');
    expect(ana?.lastExamDate).toBe('2026-02-03');
    expect(ana?.cxrResult).toBe('CLEARED');
  });

  it('the exposure registry still shows an overdue follow-up for a person whose log is past the 1,000th row', async () => {
    const { db, service } = build();
    for (let i = 0; i < MORE_THAN_ONE_ANSWER; i++) {
      db.seed('pep_logs', { employee_id: `someone-else-${i}`, exposure_date: '2026-01-10', exposure_type: 'Needle stick', prophylaxis_status: 'COMPLETED', follow_up_date: null });
    }
    db.seed('pep_logs', { employee_id: 'emp-ana', exposure_date: '2026-02-10', exposure_type: 'Needle stick', prophylaxis_status: 'ONGOING', follow_up_date: '2026-03-01' });

    const rows = await service.getPep();

    const ana = rows.find((row) => row.employeeId === 'VMMC-26-0001');
    expect(ana?.bucket).toBe('OVERDUE');
  });
});
