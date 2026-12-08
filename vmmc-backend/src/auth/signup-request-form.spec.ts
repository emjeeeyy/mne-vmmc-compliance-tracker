import { BadRequestException } from '@nestjs/common';
import { readSignupForm, type SignupRequestForm } from './signup-request-form';

const TODAY = '2026-12-09';
const DEPARTMENTS = new Set(['d-pul']);
const FORM: SignupRequestForm = {
  fullName: '  Liza   Santos ',
  departmentId: 'd-pul',
  jobTitle: '',
  birthDate: '1996-05-14',
  dateHired: '2026-11-02',
  mobileNumber: '0917 123 4567',
};

const read = (change: Partial<SignupRequestForm> = {}) => readSignupForm({ ...FORM, ...change }, DEPARTMENTS, TODAY);
const refused = (change: Partial<SignupRequestForm>, message: string) => {
  expect(() => read(change)).toThrow(BadRequestException);
  expect(() => read(change)).toThrow(message);
};

describe('what someone asking to be added types', () => {
  it('is tidied: single spaces, an empty job title left empty, the mobile number as 09XXXXXXXXX', () => {
    expect(read()).toEqual({
      full_name: 'Liza Santos',
      department_id: 'd-pul',
      job_title: null,
      birth_date: '1996-05-14',
      date_hired: '2026-11-02',
      phone: '09171234567',
    });
    expect(read({ jobTitle: ' Staff  Nurse ', mobileNumber: undefined })).toMatchObject({ job_title: 'Staff Nurse', phone: null });
  });

  it('needs a name, of a sensible length, with no markup', () => {
    refused({ fullName: '   ' }, 'Enter your name.');
    refused({ fullName: 'x'.repeat(101) }, 'Your name can be at most 100 characters.');
    refused({ fullName: '<b>Liza</b>' }, 'Your name cannot contain < or > or line breaks.');
    refused({ jobTitle: '<i>Nurse</i>' }, 'The job title cannot contain < or >.');
    refused({ jobTitle: 'x'.repeat(121) }, 'The job title can be at most 120 characters.');
  });

  it('needs one of the departments', () => {
    refused({ departmentId: 'd-made-up' }, 'Please choose your department.');
  });

  it('needs a real birth date, written year-month-day, of someone at least 15', () => {
    refused({ birthDate: '' }, 'Please check your birth date.');
    refused({ birthDate: '14/05/1996' }, 'Please check your birth date.');
    refused({ birthDate: '1996-02-30' }, 'Please check your birth date.');
    refused({ birthDate: '1949-12-31' }, 'Please check your birth date.');
    refused({ birthDate: '2011-12-10' }, 'Please check your birth date.');
    expect(read({ birthDate: '2011-12-09', dateHired: '2026-11-02' }).birth_date).toBe('2011-12-09');
  });

  it('needs the date hired, because the first exam depends on it', () => {
    refused({ dateHired: '' }, 'Please check the date you were hired.');
    refused({ dateHired: '2026-13-01' }, 'Please check the date you were hired.');
    refused({ dateHired: '1990-01-01' }, 'Please check the date you were hired.');
  });

  it('allows a start date up to a year ahead, and no further', () => {
    expect(read({ dateHired: '2027-12-09' }).date_hired).toBe('2027-12-09');
    refused({ dateHired: '2027-12-10' }, 'Please check the date you were hired.');
  });

  it('refuses a mobile number that is not Philippine, but needs none', () => {
    refused({ mobileNumber: '12345' }, 'That is not a Philippine mobile number. Write it like 09171234567, or leave it empty.');
    expect(read({ mobileNumber: '' }).phone).toBeNull();
    expect(read({ mobileNumber: '+63 917-123-4567' }).phone).toBe('09171234567');
  });
});
