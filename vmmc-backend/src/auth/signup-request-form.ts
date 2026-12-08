import { BadRequestException } from '@nestjs/common';
import {
  MAX_NAME_LENGTH,
  NAME_BLANK_MESSAGE,
  NAME_CHARACTERS_MESSAGE,
  NAME_PATTERN,
  NAME_TOO_LONG_MESSAGE,
} from '../common/person-name';
import { philippineMobile } from '../imports/staff-import';

const MAX_TITLE_LENGTH = 120;

/** What someone who is not on the staff list types to ask to be added. */
export interface SignupRequestForm {
  fullName: string;
  departmentId: string;
  jobTitle?: string;
  birthDate: string;
  dateHired: string;
  mobileNumber?: string;
}

/** The same details as they are stored. */
export interface SignupRequestDetails {
  full_name: string;
  department_id: string;
  job_title: string | null;
  birth_date: string;
  date_hired: string;
  phone: string | null;
}

/** A date written year-month-day that exists in the calendar. */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

const oneLine = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();
const yearsFrom = (today: string, years: number) => `${Number(today.slice(0, 4)) + years}${today.slice(4)}`;

/** Checks the form with the same limits as the staff list upload, and the same name rule as Account Settings. */
export function readSignupForm(
  form: SignupRequestForm,
  departmentIds: Set<string>,
  today: string,
): SignupRequestDetails {
  const refuse = (message: string): never => {
    throw new BadRequestException(message);
  };

  const name = oneLine(form.fullName);
  if (!name) refuse(NAME_BLANK_MESSAGE);
  if (name.length > MAX_NAME_LENGTH) refuse(NAME_TOO_LONG_MESSAGE);
  if (!NAME_PATTERN.test(name)) refuse(NAME_CHARACTERS_MESSAGE);

  if (!departmentIds.has(form.departmentId)) refuse('Please choose your department.');

  const title = oneLine(form.jobTitle);
  if (title.length > MAX_TITLE_LENGTH) refuse(`The job title can be at most ${MAX_TITLE_LENGTH} characters.`);
  if (!NAME_PATTERN.test(title)) refuse('The job title cannot contain < or >.');

  const birth = form.birthDate;
  if (!isDay(birth) || birth < '1950-01-01' || birth > yearsFrom(today, -15)) refuse('Please check your birth date.');

  // A new hire may ask before the first day, so a date a little ahead is allowed.
  const hired = form.dateHired;
  if (!isDay(hired) || hired < birth || hired > yearsFrom(today, 1)) refuse('Please check the date you were hired.');

  const written = oneLine(form.mobileNumber);
  const phone = written ? philippineMobile(written) : null;
  if (written && !phone) refuse('That is not a Philippine mobile number. Write it like 09171234567, or leave it empty.');

  return {
    full_name: name,
    department_id: form.departmentId,
    job_title: title || null,
    birth_date: birth,
    date_hired: hired,
    phone,
  };
}
