import { formatFullDate, todayInManila } from './format'
import type { EmploymentType } from './signup'

/** A waiting "please add me", as GET /signup-requests sends it. */
export interface SignupRequest {
  id: string
  email: string
  fullName: string
  department: string
  jobTitle: string | null
  birthDate: string | null
  dateHired: string | null
  mobileNumber: string | null
  employmentType: EmploymentType
  createdAt: string
  /** The next free Employee ID of each kind. The administrator may type the hospital's own instead. */
  suggestedIds: Record<EmploymentType, string>
  /** "Name (ID)" when the address has since joined the staff list. */
  alreadyOnList: string | null
}

export const readRequests = (raw: unknown): SignupRequest[] => (Array.isArray(raw) ? (raw as SignupRequest[]) : [])

export const waitingText = (count: number) =>
  count === 1 ? '1 person is waiting to be added.' : `${count} people are waiting to be added.`

export function requestFacts(request: SignupRequest): [string, string][] {
  const inWords = (day: string | null) => day && formatFullDate(day)
  const facts: [string, string | null][] = [
    ['Department', request.department],
    ['Job title', request.jobTitle],
    ['Born', inWords(request.birthDate)],
    ['Hired', inWords(request.dateHired)],
    ['Mobile', request.mobileNumber],
    ['Asked on', inWords(todayInManila(new Date(request.createdAt)))],
  ]
  return facts.filter((fact): fact is [string, string] => Boolean(fact[1]))
}

export const acceptedText = (name: string, employeeId: string) =>
  `${name} is now on the staff list as ${employeeId}. We emailed them how to finish.`
