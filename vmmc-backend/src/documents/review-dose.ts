import { BadRequestException } from '@nestjs/common';
import { todayInManila } from './exam-date';

/** What the reviewer types for a vaccine dose when approving an immunization certificate (the same four facts the registry
 * asks for when an administrator enters a dose directly). */
export interface ReviewDoseInput {
  vaccineType?: string;
  dose?: number;
  administeredDate?: string;
  nextDueDate?: string;
  quarter?: string;
}

/** A dose as the `immunizations` table stores it. */
export interface ResolvedDose {
  vaccine_type: string;
  dose: number;
  administered_date: string;
  next_due_date: string | null;
  quarter: string | null;
}

/** Shared with the logbook import (src/imports), which holds a file to the same dose rules. */
export const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];
export const MAX_DOSE_NUMBER = 20;

const day = (value: string) => value.slice(0, 10);

/** The day a dose was given cannot be a day that has not happened yet. Same rule, in Manila time, as an exam date
 * (see exam-date.ts); worded for a dose because the staff member enters this date on the upload form too. */
export function assertDoseDateNotInFuture(
  date: string,
  now: Date = new Date(),
): void {
  if (day(date) > todayInManila(now)) {
    throw new BadRequestException(
      'The date the dose was given cannot be in the future. Enter the day it was actually given.',
    );
  }
}

/**
 * The dose a reviewer records when approving a document, or null when the document is not an immunization certificate.
 *
 * Like the exam results (review-results.ts), the staff member does not interpret the file: the reviewer reads the
 * certificate and records the vaccine, the dose number and the date, and only that approved reading enters the record.
 * A dose field sent for any other kind of document is refused rather than ignored, so a mistake is visible.
 */
export function resolveReviewDose(
  docType: string,
  input: ReviewDoseInput,
  now: Date = new Date(),
): ResolvedDose | null {
  const sent = [
    input.vaccineType,
    input.dose,
    input.administeredDate,
    input.nextDueDate,
    input.quarter,
  ].some((v) => v !== undefined);

  if (docType !== 'IMMUNIZATION') {
    if (sent)
      throw new BadRequestException(
        'A vaccine and dose only apply to an immunization certificate.',
      );
    return null;
  }

  const vaccine = input.vaccineType?.trim();
  if (!vaccine)
    throw new BadRequestException('Record the vaccine before approving.');
  if (
    input.dose === undefined ||
    !Number.isInteger(input.dose) ||
    input.dose < 1 ||
    input.dose > MAX_DOSE_NUMBER
  ) {
    throw new BadRequestException(
      `Record the dose number (a whole number from 1 to ${MAX_DOSE_NUMBER}) before approving.`,
    );
  }
  if (!input.administeredDate)
    throw new BadRequestException(
      'Record the date the dose was given before approving.',
    );
  assertDoseDateNotInFuture(input.administeredDate, now);
  if (
    input.nextDueDate &&
    day(input.nextDueDate) < day(input.administeredDate)
  ) {
    throw new BadRequestException(
      'The next dose cannot be due before the date this dose was given.',
    );
  }
  if (input.quarter && !QUARTERS.includes(input.quarter)) {
    throw new BadRequestException('The quarter must be Q1, Q2, Q3 or Q4.');
  }

  return {
    vaccine_type: vaccine,
    dose: input.dose,
    administered_date: day(input.administeredDate),
    next_due_date: input.nextDueDate ? day(input.nextDueDate) : null,
    quarter: input.quarter || null,
  };
}
