import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { SESSION_ENDED_CODE, sessionEnded } from './session-ended';

/** Runs the filter on one exception and returns what it would have sent. */
function respond(exception: unknown) {
  const json = jest.fn();
  const status = jest.fn((_code: number) => ({ json }));
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ url: '/api/me/profile', method: 'GET' }),
    }),
  };
  new AllExceptionsFilter().catch(exception, host as never);
  return { status: status.mock.calls[0][0] as number, body: json.mock.calls[0][0] as Record<string, unknown> };
}

describe('AllExceptionsFilter', () => {
  it('keeps the usual shape for a plain error', () => {
    const { status, body } = respond(new BadRequestException('Nope.'));

    expect(status).toBe(400);
    expect(body).toMatchObject({ statusCode: 400, message: 'Nope.', error: 'BadRequestException', path: '/api/me/profile' });
    expect(body).not.toHaveProperty('code');
  });

  it('passes a machine-readable code through when the error carries one', () => {
    const { status, body } = respond(sessionEnded('Invalid or expired session.'));

    expect(status).toBe(401);
    expect(body).toMatchObject({ statusCode: 401, message: 'Invalid or expired session.', code: SESSION_ENDED_CODE });
  });

  it('a 401 that is not about the session (a wrong current password) carries no code, so the screen does not sign the person out', () => {
    const { status, body } = respond(new UnauthorizedException('Current password is incorrect.'));

    expect(status).toBe(401);
    expect(body).not.toHaveProperty('code');
  });

  it('ignores a code that is not text', () => {
    const { body } = respond(new BadRequestException({ message: 'x', code: { nested: true } }));

    expect(body).not.toHaveProperty('code');
  });

  it('never reveals the detail of an unexpected failure', () => {
    const { status, body } = respond(new Error('relation "employees" does not exist'));

    expect(status).toBe(500);
    expect(body.message).toBe('Internal server error.');
    expect(body).not.toHaveProperty('code');
  });
});
