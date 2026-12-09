import { apeBucket, clearanceBucket, DUE_SOON_DAYS } from './clearance-bucket';

// "Today" is fixed, so the edges below are real dates: day 15 is 25 December, day 16 is 26 December.
const TODAY = '2026-12-10';
const IN_15_DAYS = '2026-12-25';
const IN_16_DAYS = '2026-12-26';

describe('clearanceBucket - the three words the Health Overview charts use', () => {
  it('a cleared person is up to date, even with a deadline that has passed', () => {
    expect(clearanceBucket({ status: 'COMPLIANT', due_date: '2026-01-31' }, TODAY)).toBe('UP_TO_DATE');
  });

  it('an OVERDUE status is overdue, even when the deadline is still ahead', () => {
    expect(clearanceBucket({ status: 'OVERDUE', due_date: '2027-03-31' }, TODAY)).toBe('OVERDUE');
  });

  it('an uncleared person is overdue the day after the deadline, not on it', () => {
    expect(clearanceBucket({ status: 'PENDING', due_date: '2026-12-09' }, TODAY)).toBe('OVERDUE');
    expect(clearanceBucket({ status: 'NON_COMPLIANT', due_date: '2026-12-09' }, TODAY)).toBe('OVERDUE');
    expect(clearanceBucket({ status: 'PENDING', due_date: TODAY }, TODAY)).toBe('DUE_SOON');
  });

  it('an uncleared person is due soon up to and including day 15, and not on day 16', () => {
    expect(DUE_SOON_DAYS).toBe(15);
    expect(clearanceBucket({ status: 'PENDING', due_date: IN_15_DAYS }, TODAY)).toBe('DUE_SOON');
    expect(clearanceBucket({ status: 'PENDING', due_date: IN_16_DAYS }, TODAY)).toBe('UP_TO_DATE');
  });
});

describe('apeBucket - the stricter words the registries and the unit head cards use', () => {
  const entry = (o: Partial<{ status: string; clinical_status: string; due_date: string }>) => ({
    status: 'PENDING',
    clinical_status: 'PENDING',
    due_date: '2027-03-31',
    ...o,
  });

  it('a Critical case is overdue, even when the paperwork came in on time', () => {
    expect(apeBucket(entry({ status: 'COMPLIANT', clinical_status: 'CRITICAL' }), TODAY)).toBe('OVERDUE');
    expect(apeBucket(entry({ status: 'PENDING', clinical_status: 'CRITICAL', due_date: IN_15_DAYS }), TODAY)).toBe('OVERDUE');
  });

  it('an uncleared person with a distant deadline is due soon, never cleared', () => {
    expect(apeBucket(entry({ due_date: IN_16_DAYS }), TODAY)).toBe('DUE_SOON');
    expect(apeBucket(entry({ status: 'NON_COMPLIANT', due_date: '2027-03-31' }), TODAY)).toBe('DUE_SOON');
  });

  it('only someone cleared this cycle is up to date', () => {
    expect(apeBucket(entry({ status: 'COMPLIANT', clinical_status: 'COMPLIANT' }), TODAY)).toBe('UP_TO_DATE');
  });

  it('keeps overdue and due soon as the Health Overview words them', () => {
    expect(apeBucket(entry({ status: 'OVERDUE' }), TODAY)).toBe('OVERDUE');
    expect(apeBucket(entry({ due_date: '2026-12-09' }), TODAY)).toBe('OVERDUE');
    expect(apeBucket(entry({ due_date: IN_15_DAYS }), TODAY)).toBe('DUE_SOON');
  });
});
