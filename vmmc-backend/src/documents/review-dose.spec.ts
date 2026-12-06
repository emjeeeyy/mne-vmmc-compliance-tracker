import { BadRequestException } from '@nestjs/common';
import { assertDoseDateNotInFuture, resolveReviewDose } from './review-dose';

// 5 December 2026, 6 p.m. in Manila (10:00 UTC).
const NOW = new Date('2026-12-05T10:00:00Z');
const dose = (over: Record<string, unknown> = {}) => ({
  vaccineType: 'Influenza',
  dose: 1,
  administeredDate: '2026-11-20',
  ...over,
});

describe('resolveReviewDose: what a reviewer must record to approve an immunization certificate', () => {
  it('turns what the reviewer typed into the dose as the table stores it, trimming the vaccine and keeping only the day', () => {
    expect(
      resolveReviewDose(
        'IMMUNIZATION',
        dose({
          vaccineType: '  Hepatitis B  ',
          administeredDate: '2026-11-20T00:00:00.000Z',
          nextDueDate: '2027-11-20',
          quarter: 'Q4',
        }),
        NOW,
      ),
    ).toEqual({
      vaccine_type: 'Hepatitis B',
      dose: 1,
      administered_date: '2026-11-20',
      next_due_date: '2027-11-20',
      quarter: 'Q4',
    });
  });

  it('leaves the next dose and the quarter empty when they were not recorded', () => {
    expect(resolveReviewDose('IMMUNIZATION', dose(), NOW)).toEqual({
      vaccine_type: 'Influenza',
      dose: 1,
      administered_date: '2026-11-20',
      next_due_date: null,
      quarter: null,
    });
  });

  it.each([
    ['no vaccine', { vaccineType: undefined }, /Record the vaccine/],
    ['a blank vaccine', { vaccineType: '   ' }, /Record the vaccine/],
    ['no dose number', { dose: undefined }, /dose number/],
    ['dose number 0', { dose: 0 }, /dose number/],
    ['a fractional dose number', { dose: 1.5 }, /dose number/],
    ['dose number 21', { dose: 21 }, /dose number/],
    ['no date', { administeredDate: undefined }, /date the dose was given/],
    [
      'a date that has not happened yet',
      { administeredDate: '2026-12-06' },
      /cannot be in the future/,
    ],
    [
      'a next dose due before this one was given',
      { nextDueDate: '2026-11-19' },
      /cannot be due before/,
    ],
    ['a quarter that does not exist', { quarter: 'Q5' }, /Q1, Q2, Q3 or Q4/],
  ])('refuses %s', (_name, over, message) => {
    expect(() => resolveReviewDose('IMMUNIZATION', dose(over), NOW)).toThrow(
      BadRequestException,
    );
    expect(() => resolveReviewDose('IMMUNIZATION', dose(over), NOW)).toThrow(
      message,
    );
  });

  it('accepts the next dose due on the very day this one was given, and a dose given today', () => {
    expect(
      resolveReviewDose(
        'IMMUNIZATION',
        dose({ administeredDate: '2026-12-05', nextDueDate: '2026-12-05' }),
        NOW,
      ),
    ).toMatchObject({
      administered_date: '2026-12-05',
      next_due_date: '2026-12-05',
    });
  });

  it.each(['APE', 'HEPB_TITER'])(
    'is nothing for a %s document, and refuses a dose field sent for it instead of ignoring it',
    (docType) => {
      expect(resolveReviewDose(docType, {}, NOW)).toBeNull();
      expect(() =>
        resolveReviewDose(docType, { vaccineType: 'Influenza' }, NOW),
      ).toThrow(/only apply to an immunization certificate/);
      expect(() => resolveReviewDose(docType, { dose: 1 }, NOW)).toThrow(
        BadRequestException,
      );
      expect(() => resolveReviewDose(docType, { quarter: 'Q1' }, NOW)).toThrow(
        BadRequestException,
      );
    },
  );
});

describe('assertDoseDateNotInFuture', () => {
  it('accepts a past day and today, and refuses tomorrow and a mistyped far-future year', () => {
    expect(() => assertDoseDateNotInFuture('2026-06-15', NOW)).not.toThrow();
    expect(() => assertDoseDateNotInFuture('2026-12-05', NOW)).not.toThrow();
    expect(() => assertDoseDateNotInFuture('2026-12-06', NOW)).toThrow(
      BadRequestException,
    );
    expect(() => assertDoseDateNotInFuture('2062-06-15', NOW)).toThrow(
      /date the dose was given/,
    );
  });

  it('counts today in Manila time: early in the morning there the server clock (UTC) still says yesterday', () => {
    const earlyMorning = new Date('2026-12-04T22:30:00Z'); // 6:30 a.m. on 5 December in Manila
    expect(() =>
      assertDoseDateNotInFuture('2026-12-05', earlyMorning),
    ).not.toThrow();
    expect(() => assertDoseDateNotInFuture('2026-12-06', earlyMorning)).toThrow(
      BadRequestException,
    );
  });
});
