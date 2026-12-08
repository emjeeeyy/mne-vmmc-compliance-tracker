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

/** What the code step answers: a pass to choose a password (someone on the staff list), a pass to ask to be added, or that
 * a request from this address is already waiting. */
export interface SignupProof {
  signupToken: string
  employeeId: string | null
  recordType: EmploymentType | null
  typeMatches: boolean
}
export interface JoinPass {
  notOnList: true
  requestToken: string
  departments: { id: string; name: string }[]
}
export type CodeResult = SignupProof | JoinPass | { waiting: true }

export function nextStep(result: CodeResult): 'password' | 'request' | 'waiting' {
  if ('waiting' in result && result.waiting) return 'waiting'
  return 'notOnList' in result && result.notOnList ? 'request' : 'password'
}

export interface RequestForm {
  fullName: string
  departmentId: string
  jobTitle: string
  birthDate: string
  dateHired: string
  mobileNumber: string
}

export const EMPTY_REQUEST: RequestForm = { fullName: '', departmentId: '', jobTitle: '', birthDate: '', dateHired: '', mobileNumber: '' }

/** What is still missing, or '' when the form can be sent. The server checks the values themselves. */
export function requestProblem(form: RequestForm): string {
  if (!form.fullName.trim()) return 'Please type your full name.'
  if (!form.departmentId) return 'Please choose your department.'
  if (!form.birthDate) return 'Please give your birth date.'
  if (!form.dateHired) return 'Please give the date you were hired.'
  return form.dateHired < form.birthDate ? 'The date you were hired is before your birth date.' : ''
}

/** What is sent. The server refuses fields it does not know, and an empty optional one is left out. */
export function requestBody(requestToken: string, form: RequestForm) {
  const jobTitle = form.jobTitle.trim()
  const mobileNumber = form.mobileNumber.trim()
  return {
    requestToken,
    fullName: form.fullName.trim(),
    departmentId: form.departmentId,
    birthDate: form.birthDate,
    dateHired: form.dateHired,
    ...(jobTitle ? { jobTitle } : {}),
    ...(mobileNumber ? { mobileNumber } : {}),
  }
}
