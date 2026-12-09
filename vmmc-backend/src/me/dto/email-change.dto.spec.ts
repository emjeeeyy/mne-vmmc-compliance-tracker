import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common';
import { ConfirmEmailChangeDto, RequestEmailChangeDto } from './email-change.dto';

/** The real ValidationPipe, set up as in main.ts. */
const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
const run = <T>(metatype: new () => T, body: Record<string, unknown>) => pipe.transform(body, { type: 'body', metatype } as ArgumentMetadata) as Promise<T>;

async function messageFor<T>(metatype: new () => T, body: Record<string, unknown>): Promise<string> {
  try {
    await run(metatype, body);
  } catch (error) {
    return [((error as BadRequestException).getResponse() as { message: string | string[] }).message].flat().join(' | ');
  }
  return 'ACCEPTED';
}

describe('RequestEmailChangeDto', () => {
  it('accepts an address and trims stray spaces around it', async () => {
    await expect(run(RequestEmailChangeDto, { email: '  new@vmmc.gov.ph ' })).resolves.toMatchObject({ email: 'new@vmmc.gov.ph' });
  });

  it.each([['nothing', undefined], ['an empty box', ''], ['no @', 'new.vmmc.gov.ph'], ['not text', 12345]])('refuses %s', async (_label, email) => {
    expect(await messageFor(RequestEmailChangeDto, { email })).toContain('email');
  });

  it('refuses a field it does not know', async () => {
    expect(await messageFor(RequestEmailChangeDto, { email: 'new@vmmc.gov.ph', role: 'ADMIN' })).toContain('property role should not exist');
  });
});

describe('ConfirmEmailChangeDto', () => {
  const token = 'a.b.c';

  it('accepts a pass and a six-digit code', async () => {
    await expect(run(ConfirmEmailChangeDto, { changeToken: token, code: '482913' })).resolves.toMatchObject({ changeToken: token, code: '482913' });
  });

  it('accepts the code the way it is shown in the email, with a space in the middle', async () => {
    await expect(run(ConfirmEmailChangeDto, { changeToken: token, code: '482 913' })).resolves.toMatchObject({ code: '482913' });
  });

  it.each([['five digits', '48291'], ['seven digits', '4829130'], ['letters', 'abcdef'], ['empty', '']])('refuses a code of %s', async (_label, code) => {
    expect(await messageFor(ConfirmEmailChangeDto, { changeToken: token, code })).toContain('code');
  });

  it('refuses a missing pass', async () => {
    expect(await messageFor(ConfirmEmailChangeDto, { code: '482913' })).toContain('changeToken');
  });
});
