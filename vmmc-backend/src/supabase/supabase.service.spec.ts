import { ConfigService } from '@nestjs/config';
import { SupabaseService } from './supabase.service';

function build(getUserById: jest.Mock) {
  const config = {
    getOrThrow: jest.fn((key: string) => (key === 'SUPABASE_URL' ? 'https://example.supabase.co' : 'test-key')),
  } as unknown as ConfigService;
  const service = new SupabaseService(config);
  // createClient() does no I/O, so swapping the client for a stub is all the isolation these tests need.
  (service as unknown as { client: unknown }).client = { auth: { admin: { getUserById } } };
  return service;
}

describe('SupabaseService.signInWithPassword', () => {
  const OK = { data: { session: { access_token: 'token-1' } }, error: null };
  const BAD = { data: { session: null }, error: { message: 'Invalid login credentials' } };

  function buildSignIn(results: unknown[], authEmail = 'auth-address@vmmc.gov.ph') {
    const service = build(jest.fn());
    const signIn = jest.fn();
    for (const result of results) signIn.mockResolvedValueOnce(result);
    jest.spyOn(service, 'getAnonClient').mockReturnValue({ auth: { signInWithPassword: signIn } } as never);
    const getSignInEmail = jest.spyOn(service, 'getSignInEmail').mockResolvedValue(authEmail);
    return { service, signIn, getSignInEmail };
  }

  // The normal sign-in must cost no extra round trip: an extra Supabase call on every login pushed a slow connection closer
  // to the browser's 10-second limit, which then repeated the login by itself.
  it('signs in with the contact address and makes no Auth lookup when that works', async () => {
    const { service, signIn, getSignInEmail } = buildSignIn([OK]);

    await expect(service.signInWithPassword('auth-1', 'contact@vmmc.gov.ph', 'pw')).resolves.toBe(OK);

    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith({ email: 'contact@vmmc.gov.ph', password: 'pw' });
    expect(getSignInEmail).not.toHaveBeenCalled();
  });

  it('after a failure, asks Auth for its own address and signs in with it when it differs (the lockout fix)', async () => {
    const { service, signIn, getSignInEmail } = buildSignIn([BAD, OK]);

    await expect(service.signInWithPassword('auth-1', 'contact@vmmc.gov.ph', 'pw')).resolves.toBe(OK);

    expect(getSignInEmail).toHaveBeenCalledWith('auth-1', 'contact@vmmc.gov.ph');
    expect(signIn).toHaveBeenNthCalledWith(1, { email: 'contact@vmmc.gov.ph', password: 'pw' });
    expect(signIn).toHaveBeenNthCalledWith(2, { email: 'auth-address@vmmc.gov.ph', password: 'pw' });
  });

  it('does not try a second time when the Auth address is the same (an ordinary wrong password)', async () => {
    const { service, signIn } = buildSignIn([BAD], ' CONTACT@vmmc.gov.ph');

    await expect(service.signInWithPassword('auth-1', 'contact@vmmc.gov.ph', 'wrong')).resolves.toBe(BAD);

    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('still fails, after trying both addresses, when the password is wrong on a mismatched account', async () => {
    const { service, signIn } = buildSignIn([BAD, BAD]);

    const result = await service.signInWithPassword('auth-1', 'contact@vmmc.gov.ph', 'wrong');

    expect(result.error).toBeTruthy();
    expect(signIn).toHaveBeenCalledTimes(2);
  });
});

describe('SupabaseService.getSignInEmail', () => {
  it("returns the Auth account's own address, even when it differs from the contact address", async () => {
    const getUserById = jest.fn().mockResolvedValue({ data: { user: { email: 'auth-address@vmmc.gov.ph' } }, error: null });

    await expect(build(getUserById).getSignInEmail('auth-1', 'contact@vmmc.gov.ph')).resolves.toBe('auth-address@vmmc.gov.ph');

    expect(getUserById).toHaveBeenCalledWith('auth-1');
  });

  it('falls back to the contact address when there is no linked Auth account, without calling Auth', async () => {
    const getUserById = jest.fn();

    await expect(build(getUserById).getSignInEmail(null, 'contact@vmmc.gov.ph')).resolves.toBe('contact@vmmc.gov.ph');
    await expect(build(getUserById).getSignInEmail(undefined, 'contact@vmmc.gov.ph')).resolves.toBe('contact@vmmc.gov.ph');

    expect(getUserById).not.toHaveBeenCalled();
  });

  it('falls back when Auth answers with an error', async () => {
    const getUserById = jest.fn().mockResolvedValue({ data: { user: null }, error: { message: 'User not found' } });

    await expect(build(getUserById).getSignInEmail('auth-1', 'contact@vmmc.gov.ph')).resolves.toBe('contact@vmmc.gov.ph');
  });

  it('falls back when the Auth user has no email', async () => {
    const getUserById = jest.fn().mockResolvedValue({ data: { user: { email: undefined } }, error: null });

    await expect(build(getUserById).getSignInEmail('auth-1', 'contact@vmmc.gov.ph')).resolves.toBe('contact@vmmc.gov.ph');
  });

  it('falls back when the lookup itself throws (a network hiccup is never worse than before)', async () => {
    const getUserById = jest.fn().mockRejectedValue(new Error('fetch failed'));

    await expect(build(getUserById).getSignInEmail('auth-1', 'contact@vmmc.gov.ph')).resolves.toBe('contact@vmmc.gov.ph');
  });
});
