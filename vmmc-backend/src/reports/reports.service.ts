import { ForbiddenException, Injectable } from '@nestjs/common';
import { parseEmploymentTypeFromEmployeeId } from '../common/assert-access';
import { EmployeeContext, NO_DEPARTMENT } from '../auth/types/role';
import { SupabaseService } from '../supabase/supabase.service';
import { SCREENING_EXEMPT_ROLE } from '../common/screened';
import { BiologicalMatrixRow, ClearanceSummaryRow, DelinquencyRow, PiiIndexRow } from './types';
import { ACTIVE_STATUS } from '../common/employment-status';
import { daysFromTo, manilaYear, todayInManila } from '../common/manila-date';
import { readPages } from '../common/read-pages';
import { currentExams, examYears } from '../compliance/current-exam';

@Injectable()
export class ReportsService {
  constructor(private readonly supabaseService: SupabaseService) {}

  async getDelinquencyLog(currentUser: EmployeeContext, department?: string): Promise<DelinquencyRow[]> {
    const departmentId = await this.resolveScopedDepartmentId(currentUser, department);
    const client = this.supabaseService.getClient();
    const today = todayInManila();

    let employeeQuery = client
      .from('employees')
      .select('id, employee_id, full_name, departments!employees_department_id_fkey(name)')
      .eq('employment_status', ACTIVE_STATUS)
      .neq('role', SCREENING_EXEMPT_ROLE);
    if (departmentId) employeeQuery = employeeQuery.eq('department_id', departmentId);
    const { data: employees } = await employeeQuery;
    if (!employees || employees.length === 0) return [];

    const employeeIds = employees.map((e) => e.id);
    type LateRow = { employee_id: string; cycle_year: number; window_open_date: string; status: string; due_date: string };
    const records = await readPages<LateRow>((from, to) =>
      client
        .from('compliance_records')
        .select('employee_id, cycle_year, window_open_date, status, due_date')
        .in('cycle_year', examYears(today))
        .in('employee_id', employeeIds)
        .order('id')
        .range(from, to)
        .returns<LateRow[]>(),
    );
    // Who is behind today, on the exam they are on, whichever year it is from.
    const late = currentExams(records, today).filter((r) => r.status === 'NON_COMPLIANT' || r.status === 'OVERDUE');

    const employeesById = new Map(employees.map((e) => [e.id, e]));

    return late.map((r) => {
      const employee = employeesById.get(r.employee_id);
      const dept = Array.isArray(employee?.departments) ? employee?.departments[0] : employee?.departments;
      return {
        employeeId: employee?.employee_id ?? '',
        fullName: employee?.full_name ?? '',
        department: dept?.name ?? '',
        status: r.status as DelinquencyRow['status'],
        dueDate: r.due_date,
        daysOverdue: Math.max(0, daysFromTo(r.due_date, today)),
      };
    });
  }

  async getClearanceSummary(currentUser: EmployeeContext, department?: string): Promise<ClearanceSummaryRow[]> {
    const departmentId = await this.resolveScopedDepartmentId(currentUser, department);
    const client = this.supabaseService.getClient();
    const cycleYear = manilaYear();

    let deptQuery = client.from('departments').select('id, name, code');
    if (departmentId) deptQuery = deptQuery.eq('id', departmentId);
    const { data: departments } = await deptQuery;
    if (!departments || departments.length === 0) return [];

    const rows: ClearanceSummaryRow[] = [];
    for (const dept of departments) {
      const { data: employees } = await client
        .from('employees')
        .select('id')
        .eq('department_id', dept.id)
        .eq('employment_status', ACTIVE_STATUS)
        .neq('role', SCREENING_EXEMPT_ROLE);
      const employeeIds = (employees ?? []).map((e) => e.id);
      if (employeeIds.length === 0) {
        rows.push({
          department: dept.name,
          departmentCode: dept.code,
          totalEmployees: 0,
          compliant: 0,
          pending: 0,
          nonCompliant: 0,
          overdue: 0,
          complianceRate: 0,
        });
        continue;
      }

      const { data: records } = await client
        .from('compliance_records')
        .select('status')
        .eq('cycle_year', cycleYear)
        .in('employee_id', employeeIds);

      const compliant = (records ?? []).filter((r) => r.status === 'COMPLIANT').length;
      const pending = (records ?? []).filter((r) => r.status === 'PENDING').length;
      const nonCompliant = (records ?? []).filter((r) => r.status === 'NON_COMPLIANT').length;
      const overdue = (records ?? []).filter((r) => r.status === 'OVERDUE').length;
      const total = records?.length ?? 0;

      rows.push({
        department: dept.name,
        departmentCode: dept.code,
        totalEmployees: total,
        compliant,
        pending,
        nonCompliant,
        overdue,
        complianceRate: total > 0 ? Math.round((compliant / total) * 100) : 0,
      });
    }
    return rows;
  }

  async getBiologicalMatrix(currentUser: EmployeeContext, department?: string): Promise<BiologicalMatrixRow[]> {
    const departmentId = await this.resolveScopedDepartmentId(currentUser, department);
    const client = this.supabaseService.getClient();

    let employeeQuery = client
      .from('employees')
      .select('id, employee_id, full_name, departments!employees_department_id_fkey(name)')
      .eq('employment_status', ACTIVE_STATUS)
      .neq('role', SCREENING_EXEMPT_ROLE);
    if (departmentId) employeeQuery = employeeQuery.eq('department_id', departmentId);
    const { data: employees } = await employeeQuery;
    if (!employees || employees.length === 0) return [];

    const employeeIds = employees.map((e) => e.id);
    const { data: logs, error } = await client
      .from('pep_logs')
      .select('employee_id, exposure_date, exposure_type, prophylaxis_status, follow_up_date, notes')
      .in('employee_id', employeeIds)
      .order('exposure_date', { ascending: false });
    if (error) throw error;

    const employeesById = new Map(employees.map((e) => [e.id, e]));
    return (logs ?? []).map((log) => {
      const employee = employeesById.get(log.employee_id);
      const dept = Array.isArray(employee?.departments) ? employee?.departments[0] : employee?.departments;
      return {
        employeeId: employee?.employee_id ?? '',
        fullName: employee?.full_name ?? '',
        department: dept?.name ?? '',
        exposureDate: log.exposure_date,
        exposureType: log.exposure_type,
        prophylaxisStatus: log.prophylaxis_status,
        followUpDate: log.follow_up_date,
        notes: log.notes,
      };
    });
  }

  /** ADMIN-only (enforced at the controller — see ReportsController's method-level @Roles
   * override) — unlike the other three reports, this one is deliberately never department-scoped
   * or UNIT_HEAD-accessible: it's a hospital-wide personal-data index (Aug 31 feedback), and PII
   * exposure should default to the narrowest role, not the same UNIT_HEAD/ADMIN split the
   * compliance-focused reports use. employmentType is derived from the employee_id format
   * (VMMC-COS-YY-NNNN vs VMMC-YY-NNNN) via the same parser signup/assert-access already use —
   * there's no separate stored column for it. */
  async getPiiIndex(): Promise<PiiIndexRow[]> {
    const { data, error } = await this.supabaseService
      .getClient()
      .from('employees')
      .select('employee_id, full_name, job_title, email, phone, birth_date, role, departments!employees_department_id_fkey(name)')
      .eq('employment_status', ACTIVE_STATUS)
      .order('full_name', { ascending: true });
    if (error) throw error;

    return (data ?? []).map((row) => {
      const dept = Array.isArray(row.departments) ? row.departments[0] : row.departments;
      return {
        employeeId: row.employee_id,
        fullName: row.full_name,
        employmentType: parseEmploymentTypeFromEmployeeId(row.employee_id),
        department: dept?.name ?? '',
        jobTitle: row.job_title,
        email: row.email,
        phone: row.phone,
        birthDate: row.birth_date,
        role: row.role,
      };
    });
  }

  /** Same access model as the Compliance Tracker: UNIT_HEAD is forced to their own department
   * regardless of what's requested; ADMIN may pass any department code or omit it for all;
   * STAFF has no business viewing cross-employee report rows. */
  private async resolveScopedDepartmentId(currentUser: EmployeeContext, department?: string): Promise<string | undefined> {
    if (currentUser.role === 'STAFF') {
      throw new ForbiddenException('You do not have permission to view reports.');
    }
    if (currentUser.role === 'UNIT_HEAD') {
      return currentUser.departmentId ?? NO_DEPARTMENT;
    }
    if (!department || department === 'All Departments') return undefined;

    const { data: dept } = await this.supabaseService
      .getClient()
      .from('departments')
      .select('id')
      .eq('code', department)
      .maybeSingle();
    return dept?.id ?? '00000000-0000-0000-0000-000000000000';
  }
}
