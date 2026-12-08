export type EmploymentType = 'PERMANENT' | 'COS'

const TYPE_NAMES: Record<EmploymentType, string> = { PERMANENT: 'Permanent Staff', COS: 'COS Staff' }

/** What is wrong with the password typed twice, or '' when it can be sent. The server checks the length again. */
export function passwordProblem(password: string, confirmation: string): string {
  if (!password || !confirmation) return 'Please type your new password twice.'
  if (password.length < 8) return 'Your password needs at least 8 characters.'
  return password === confirmation ? '' : 'The two passwords do not match.'
}

/** Shown when the staff type chosen differs from the record. The record's Employee ID is kept either way. */
export function typeMismatchNotice(
  chosen: EmploymentType | null,
  proof: { typeMatches: boolean; recordType: EmploymentType | null; employeeId: string | null },
): string {
  if (proof.typeMatches || !chosen || !proof.recordType) return ''
  return `You chose ${TYPE_NAMES[chosen]}, but your record says ${TYPE_NAMES[proof.recordType]}. Your Employee ID stays ${proof.employeeId}. If your record is wrong, tell the administrator.`
}
