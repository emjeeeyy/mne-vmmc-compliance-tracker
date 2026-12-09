import 'reflect-metadata';
import { THROTTLER_LIMIT, THROTTLER_TTL } from '@nestjs/throttler/dist/throttler.constants';
import { AuthController } from './auth.controller';

/**
 * How many times one address may call each sign-in route in a minute (HANDOFF row 33).
 *
 * Before, only the global 120 a minute covered these routes, shared by everything an address does, so a script could use all of
 * it on guessing codes or on asking for emails. These numbers are a backstop and are generous on purpose: the browser calls
 * the API directly, and a whole ward behind the hospital's one public address shares one count. The protection that does not
 * depend on the address is per account: five tries per code (verify-otp, verify-login-otp, signup/verify) and no more than one
 * code every 30 seconds (forgot-password, login).
 */
const LIMITS: Record<string, number> = {
  login: 60,
  verifyLoginOtp: 60,
  signup: 20,
  verifySignup: 30,
  completeSignup: 20,
  requestToJoin: 10,
  firstLoginChangePassword: 20,
  forgotPassword: 20,
  verifyOtp: 30,
  resetPassword: 20,
};

const proto = AuthController.prototype as unknown as Record<string, (...args: never[]) => unknown>;
const routes = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor' && Reflect.getMetadata('path', proto[name]) !== undefined);
const limitOf = (name: string): unknown => Reflect.getMetadata(`${THROTTLER_LIMIT}default`, proto[name]);
const ttlOf = (name: string): unknown => Reflect.getMetadata(`${THROTTLER_TTL}default`, proto[name]);

describe('AuthController - a limit of its own on every sign-in route', () => {
  it.each(Object.entries(LIMITS))('%s allows %i a minute from one address', (name, limit) => {
    expect(limitOf(name)).toBe(limit);
    expect(ttlOf(name)).toBe(60_000);
  });

  it('leaves no route without one, unless it needs a signed-in session (logout)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(Object.keys(LIMITS).length + 1);
    const unlimited = routes.filter((name) => limitOf(name) === undefined && Reflect.getMetadata('__guards__', proto[name]) === undefined);

    expect(unlimited).toEqual([]);
  });

  it('keeps each limit at or under the 120 a minute everything else shares, or it would loosen what was there', () => {
    for (const name of Object.keys(LIMITS)) expect(limitOf(name) as number).toBeLessThanOrEqual(120);
  });
});
