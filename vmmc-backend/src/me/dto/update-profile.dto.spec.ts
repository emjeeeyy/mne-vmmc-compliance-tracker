import {
  ArgumentMetadata,
  BadRequestException,
  ValidationPipe,
} from '@nestjs/common';
import { UpdateProfileDto } from './update-profile.dto';

/** The real ValidationPipe, set up as in main.ts, so the test sees what the API really does with a name. */
const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
});
const meta: ArgumentMetadata = { type: 'body', metatype: UpdateProfileDto };

const send = (body: Record<string, unknown>) =>
  pipe.transform(body, meta) as Promise<UpdateProfileDto>;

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

describe('UpdateProfileDto: the name a person may set for themselves', () => {
  it.each([
    'Ana Reyes',
    "Maria O'Brien-Santos",
    'Dela Cruz, Juan Jr.',
    'Muñoz Núñez',
    '李小龍',
    'A',
  ])('accepts a real name: %s', async (name) => {
    await expect(send({ fullName: name })).resolves.toMatchObject({
      fullName: name,
    });
  });

  it('accepts exactly 100 characters and refuses 101', async () => {
    expect(await messageFor({ fullName: 'a'.repeat(100) })).toBe('ACCEPTED');
    expect(await messageFor({ fullName: 'a'.repeat(101) })).toBe(
      'Your name can be at most 100 characters.',
    );
  });

  it('trims the name before it is saved, so stray spaces never reach the database', async () => {
    await expect(send({ fullName: '  Ana Reyes \t' })).resolves.toMatchObject({
      fullName: 'Ana Reyes',
    });
  });

  it('refuses a blank name, including one that is only spaces', async () => {
    expect(await messageFor({ fullName: '' })).toContain('Enter your name.');
    expect(await messageFor({ fullName: '    ' })).toContain(
      'Enter your name.',
    );
  });

  it.each([
    ['a tag', '<b>Ana</b>'],
    ['a link', '<a href="https://evil.test">Sign in</a>'],
    ['a lone <', 'Ana < Reyes'],
    ['a lone >', 'Ana > Reyes'],
    ['a line break', 'Ana\nReyes'],
    ['a carriage return', 'Ana\rReyes'],
    ['a tab inside', 'Ana\tReyes'],
    ['a NUL', 'Ana\u0000Reyes'],
  ])('refuses %s', async (_label, name) => {
    expect(await messageFor({ fullName: name })).toBe(
      'Your name cannot contain < or > or line breaks.',
    );
  });

  it('refuses a name that is not text', async () => {
    expect(await messageFor({ fullName: 12345 })).toContain(
      'fullName must be a string',
    );
  });

  it('still lets the other fields through when no name is sent, and does not invent one', async () => {
    const dto = await send({ email: 'ana@example.com' });
    expect(dto.fullName).toBeUndefined();
    expect(dto.email).toBe('ana@example.com');
  });

  describe('the mobile number', () => {
    it('accepts a full international number and keeps it as typed', async () => {
      await expect(send({ phone: '+639171234567' })).resolves.toMatchObject({ phone: '+639171234567' });
    });

    // Real bug (found 9 Dec 2026): there was no way to take a number off the account. null is "remove it".
    it('accepts null, which removes the number', async () => {
      const dto = await send({ phone: null });
      expect(dto.phone).toBeNull();
    });

    it.each([['an empty box', ''], ['only spaces', '   ']])('reads %s as "remove the number" (null), not as an invalid number', async (_label, blank) => {
      const dto = await send({ phone: blank });
      expect(dto.phone).toBeNull();
    });

    it('still refuses something that is not a phone number, including the local 09 form the server cannot use', async () => {
      expect(await messageFor({ phone: '09171234567' })).toContain('phone must be a valid phone number');
      expect(await messageFor({ phone: 'call me' })).toContain('phone must be a valid phone number');
    });

    it('does not invent a number when none is sent', async () => {
      const dto = await send({ fullName: 'Ana Reyes' });
      expect(dto.phone).toBeUndefined();
    });
  });

  it('still refuses a field it does not know', async () => {
    expect(await messageFor({ fullName: 'Ana', role: 'ADMIN' })).toContain(
      'property role should not exist',
    );
  });
});
