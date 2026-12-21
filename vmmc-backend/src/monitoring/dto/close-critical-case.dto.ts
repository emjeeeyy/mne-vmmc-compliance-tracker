import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  MAX_NAME_LENGTH,
  NAME_PATTERN,
  trimString,
} from '../../common/person-name';

export const MAX_CLEARANCE_NOTE_LENGTH = 500;

/** A note may run to several lines, so line breaks and tabs are fine; any other control character is not. */
export const NOTE_PATTERN = /^(?:[^\p{Cc}]|[\t\n\r])*$/u;

export const PHYSICIAN_NAME_BLANK_MESSAGE = "Enter the physician's name.";
export const PHYSICIAN_NAME_TOO_LONG_MESSAGE = `The physician's name can be at most ${MAX_NAME_LENGTH} characters.`;
export const PHYSICIAN_NAME_CHARACTERS_MESSAGE =
  "The physician's name cannot contain < or > or line breaks.";
export const CLEARANCE_DATE_FORMAT_MESSAGE =
  'Enter the clearance date as a day (YYYY-MM-DD).';
export const CLEARANCE_DATE_REAL_MESSAGE =
  'Enter a real calendar date for the clearance.';
export const NOTE_TOO_LONG_MESSAGE = `The note can be at most ${MAX_CLEARANCE_NOTE_LENGTH} characters.`;
export const NOTE_CHARACTERS_MESSAGE =
  'The note cannot contain control characters.';

/**
 * What the administrator records to close a Critical case: who the physician is, the day the physician cleared the
 * person, and an optional note. The administrator decides nothing clinical (an administrator cannot declare medical fitness); this is
 * the evidence that the physician did.
 */
export class CloseCriticalCaseDto {
  @ApiProperty({
    maxLength: MAX_NAME_LENGTH,
    description: 'The physician who cleared the person.',
  })
  @Transform(trimString)
  @IsString({ message: PHYSICIAN_NAME_BLANK_MESSAGE })
  @MinLength(1, { message: PHYSICIAN_NAME_BLANK_MESSAGE })
  @MaxLength(MAX_NAME_LENGTH, { message: PHYSICIAN_NAME_TOO_LONG_MESSAGE })
  @Matches(NAME_PATTERN, { message: PHYSICIAN_NAME_CHARACTERS_MESSAGE })
  physicianName: string;

  @ApiProperty({
    example: '2026-12-05',
    description: 'The day the physician cleared the person, as YYYY-MM-DD.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: CLEARANCE_DATE_FORMAT_MESSAGE })
  @IsISO8601({ strict: true }, { message: CLEARANCE_DATE_REAL_MESSAGE })
  clearanceDate: string;

  @ApiPropertyOptional({
    maxLength: MAX_CLEARANCE_NOTE_LENGTH,
    description:
      'A short note about the clearance (for example a reference number). Optional.',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(MAX_CLEARANCE_NOTE_LENGTH, { message: NOTE_TOO_LONG_MESSAGE })
  @Matches(NOTE_PATTERN, { message: NOTE_CHARACTERS_MESSAGE })
  note?: string;
}
