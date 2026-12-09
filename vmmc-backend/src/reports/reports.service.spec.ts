import { EmployeeContext } from '../auth/types/role';
import { SupabaseService } from '../supabase/supabase.service';
import { InMemoryDatabase } from '../test-utils/in-memory-supabase';
import { ReportsService } from './reports.service';

const ADMIN = { id: 'emp-admin', role: 'ADMIN', departmentId: null } as unknown as EmployeeContext;

describe('ReportsService.getBiologicalMatrix', () => {
  it('lists staff and unit head exposures, and none of an administrator (common/screened.ts)', async () => {
    const db = new InMemoryDatabase();
    db.seed('departments', { id: 'd-pul', name: 'Pulmonary Medicine', code: 'PUL' });
    const person = (id: string, role: string, department: string | null) =>
      db.seed('employees', { id, employee_id: id, full_name: id, role, department_id: department, employment_status: 'ACTIVE' });
    person('emp-ana', 'STAFF', 'd-pul');
    person('emp-head', 'UNIT_HEAD', 'd-pul');
    person('emp-admin', 'ADMIN', null);
    for (const id of ['emp-ana', 'emp-head', 'emp-admin']) {
      db.seed('pep_logs', { employee_id: id, exposure_date: '2026-03-15', exposure_type: 'Needlestick injury', prophylaxis_status: 'PENDING' });
    }
    const service = new ReportsService({ getClient: () => db.client } as unknown as SupabaseService);

    const rows = await service.getBiologicalMatrix(ADMIN);

    expect(rows.map((row) => row.employeeId).sort()).toEqual(['emp-ana', 'emp-head']);
  });
});
