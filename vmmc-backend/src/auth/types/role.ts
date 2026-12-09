export type Role = 'STAFF' | 'UNIT_HEAD' | 'ADMIN';

export interface EmployeeContext {
  id: string;
  authUserId: string;
  employeeId: string;
  fullName: string;
  jobTitle: string | null;
  email: string;
  role: Role;
  /** null for an administrator, who belongs to no department. */
  departmentId: string | null;
  birthDate: string;
  twoFactorEnabled: boolean;
}

/** Matches no department. A query scoped to "your own department" uses it, so someone with none sees nothing, not everything. */
export const NO_DEPARTMENT = '00000000-0000-0000-0000-000000000000';
