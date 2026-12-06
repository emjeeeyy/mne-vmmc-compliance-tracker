import {
  ArgumentMetadata,
  BadRequestException,
  ValidationPipe,
} from '@nestjs/common';
import { CloseCriticalCaseDto } from './close-critical-case.dto';

/** The real ValidationPipe, set up as in main.ts, so the test sees what the API really does with the request. */
const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
});
const meta: ArgumentMetadata = { type: 'body', metatype: CloseCriticalCaseDto };

const valid = {
  physicianName: 'Dr. Elena Cruz',
  clearanceDate: '2026-06-19',
  note: 'Ref 2026-0412',
};

/** The valid record with one field left out. */
const without = (field: keyof typeof valid): Record<string, unknown> =>
  Object.fromEntries(Object.entries(valid).filter(([key]) => key !== field));

const send = (body: Record<string, unknown>) =>
  pipe.transform(body, meta) as Promise<CloseCriticalCaseDto>;

async function messageFor(body: Record<string, unknown>): Promise<string> {
  try {
    await send(body);
  } catch (error) {
    const response = (error as BadRequestException).getResponse() as {
      message: string | string[];
    };
    return [response.message].flat().join(' | ');
  }
  return 'ACCEPTED';
}

describe('CloseCriticalCaseDto: what an administrator records to close a case', () => {
  it('accepts a full record, and the note is optional', async () => {
    await expect(send(valid)).resolves.toMatchObject(valid);
    const withoutNote = without('note');
    await expect(send(withoutNote)).resolves.toMatchObject(withoutNote);
  });

  it('trims the physician name and the note', async () => {
    await expect(
      send({ ...valid, physicianName: '  Dr. Cruz  ', note: '  ok  ' }),
    ).resolves.toMatchObject({ physicianName: 'Dr. Cruz', note: 'ok' });
  });

  describe('the physician name', () => {
    it.each([
      "Dr. Maria O'Brien-Santos",
      'Dr. Dela Cruz, Jr.',
      'Dr. Muñoz',
      '李醫生',
    ])('accepts a real name: %s', async (physicianName) => {
      expect(await messageFor({ ...valid, physicianName })).toBe('ACCEPTED');
    });

    it('is required, and a blank one is refused', async () => {
      const blank = "Enter the physician's name.";
      expect(
        await messageFor({ clearanceDate: valid.clearanceDate }),
      ).toContain(blank);
      expect(await messageFor({ ...valid, physicianName: '' })).toBe(blank);
      expect(await messageFor({ ...valid, physicianName: '    ' })).toBe(blank);
      expect(await messageFor({ ...valid, physicianName: 42 })).toContain(
        blank,
      );
    });

    it('accepts exactly 100 characters and refuses 101', async () => {
      expect(
        await messageFor({ ...valid, physicianName: 'a'.repeat(100) }),
      ).toBe('ACCEPTED');
      expect(
        await messageFor({ ...valid, physicianName: 'a'.repeat(101) }),
      ).toBe("The physician's name can be at most 100 characters.");
    });

    it.each([
      ['a tag', '<b>Dr. Cruz</b>'],
      ['a line break', 'Dr.\nCruz'],
      ['a NUL', 'Dr.\u0000Cruz'],
    ])('refuses %s', async (_label, physicianName) => {
      expect(await messageFor({ ...valid, physicianName })).toBe(
        "The physician's name cannot contain < or > or line breaks.",
      );
    });
  });

  describe('the clearance date', () => {
    it('must be a day written YYYY-MM-DD', async () => {
      for (const clearanceDate of [
        '19/06/2026',
        '2026-6-19',
        '2026-06-19T08:00:00Z',
        'yesterday',
        '',
      ]) {
        expect(await messageFor({ ...valid, clearanceDate })).toContain(
          'Enter the clearance date as a day (YYYY-MM-DD).',
        );
      }
    });

    it('must be a real calendar day', async () => {
      for (const clearanceDate of ['2026-02-30', '2026-13-01', '2026-00-10']) {
        expect(await messageFor({ ...valid, clearanceDate })).toBe(
          'Enter a real calendar date for the clearance.',
        );
      }
      expect(await messageFor({ ...valid, clearanceDate: '2028-02-29' })).toBe(
        'ACCEPTED',
      );
    });

    it('is required', async () => {
      expect(await messageFor(without('clearanceDate'))).toContain(
        'Enter the clearance date as a day (YYYY-MM-DD).',
      );
    });
  });

  describe('the note', () => {
    it('may run to several lines', async () => {
      expect(
        await messageFor({
          ...valid,
          note: 'Seen on ward round.\nRef 0412\tOK',
        }),
      ).toBe('ACCEPTED');
    });

    it('accepts exactly 500 characters and refuses 501', async () => {
      expect(await messageFor({ ...valid, note: 'n'.repeat(500) })).toBe(
        'ACCEPTED',
      );
      expect(await messageFor({ ...valid, note: 'n'.repeat(501) })).toBe(
        'The note can be at most 500 characters.',
      );
    });

    it('refuses other control characters', async () => {
      expect(await messageFor({ ...valid, note: 'a\u0000b' })).toBe(
        'The note cannot contain control characters.',
      );
      expect(await messageFor({ ...valid, note: 'a\u007fb' })).toBe(
        'The note cannot contain control characters.',
      );
    });
  });

  it('refuses a field it does not know, so nothing can be slipped in', async () => {
    expect(await messageFor({ ...valid, recordedById: 'someone-else' })).toBe(
      'property recordedById should not exist',
    );
  });
});
