import type { SupabaseService } from '../supabase/supabase.service';

/**
 * A Critical case stays open until an administrator records the physician's clearance, whatever the year (team decision,
 * 8 December 2026). The flag is on the record of the year the result belongs to, so anything that reads this year's records
 * to show a person's clinical status must also ask for the cases still open from earlier years, or they vanish at New Year.
 *
 * Returns each such person with the latest earlier year that is still open. Throws when it cannot be read: a failed query
 * must never be answered with "no open cases".
 */
export async function earlierOpenCases(
  client: ReturnType<SupabaseService['getClient']>,
  cycleYear: number,
  employeeId?: string,
): Promise<Map<string, number>> {
  let query = client.from('compliance_records').select('employee_id, cycle_year').eq('clinical_status', 'CRITICAL').lt('cycle_year', cycleYear);
  if (employeeId) query = query.eq('employee_id', employeeId);
  const { data, error } = await query.returns<{ employee_id: string; cycle_year: number }[]>();
  if (error) throw error;

  const years = new Map<string, number>();
  for (const row of data ?? []) years.set(row.employee_id, Math.max(row.cycle_year, years.get(row.employee_id) ?? 0));
  return years;
}
