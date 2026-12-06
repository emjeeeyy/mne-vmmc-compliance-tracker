import { ACTIVE_STATUS, EMPLOYMENT_STATUSES, EMPLOYMENT_STATUS_LABELS, isActiveEmployee, normalizeEmploymentStatus } from './employment-status';

describe('isActiveEmployee — the one definition of "active"', () => {
  it('is true only for exactly ACTIVE', () => {
    expect(isActiveEmployee('ACTIVE')).toBe(true);
    expect(isActiveEmployee(ACTIVE_STATUS)).toBe(true);
  });

  it('is false for every other value, including a missing one (fail closed) and any case variant', () => {
    for (const status of ['INACTIVE', 'ON_LEAVE', 'On Leave', 'active', 'Active', ' ACTIVE', '', null, undefined]) {
      expect(isActiveEmployee(status as string | null | undefined)).toBe(false);
    }
  });
});

describe('normalizeEmploymentStatus — what a request may ask for', () => {
  it('accepts the two real statuses however they were typed', () => {
    expect(normalizeEmploymentStatus('ACTIVE')).toBe('ACTIVE');
    expect(normalizeEmploymentStatus('active')).toBe('ACTIVE');
    expect(normalizeEmploymentStatus('  Inactive ')).toBe('INACTIVE');
    expect(normalizeEmploymentStatus('INACTIVE')).toBe('INACTIVE');
  });

  it('rejects free text, other statuses and anything that is not a string', () => {
    for (const value of ['On Leave', 'ON_LEAVE', 'resigned', 'in active', 'Inactive!', '', '   ', null, undefined, 5 as unknown as string]) {
      expect(normalizeEmploymentStatus(value)).toBeNull();
    }
  });

  it('every allowed status has a label for screens and notices', () => {
    for (const status of EMPLOYMENT_STATUSES) expect(EMPLOYMENT_STATUS_LABELS[status]).toEqual(expect.any(String));
  });
});
