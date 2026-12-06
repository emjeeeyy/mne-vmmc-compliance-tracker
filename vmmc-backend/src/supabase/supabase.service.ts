import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupabaseClient, createClient } from '@supabase/supabase-js';

@Injectable()
export class SupabaseService {
  private readonly client: SupabaseClient;
  private readonly url: string;
  private readonly anonKey: string;

  constructor(configService: ConfigService) {
    this.url = configService.getOrThrow<string>('SUPABASE_URL');
    this.anonKey = configService.getOrThrow<string>('SUPABASE_ANON_KEY');

    this.client = createClient(this.url, configService.getOrThrow<string>('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  /** Service-role client — bypasses RLS. Only for use inside the backend, never forwarded to clients. */
  getClient(): SupabaseClient {
    return this.client;
  }

  /**
   * The email the Supabase Auth account really signs in with.
   *
   * `employees.email` is the contact address (it receives the 2FA code and the reminders); `signInWithPassword` needs the
   * Auth account's own email. They are meant to be equal, but nothing forces it: an address edited by hand in the
   * database, or saved by the old Account Settings that wrote only `employees.email`, made every correct password look
   * wrong and locked the person out (confirmed live on 3 December 2026). Looking the sign-in address up from the Auth
   * account itself means a mismatch can never block a sign-in again.
   *
   * Falls back to `fallback` (the previous behaviour) when there is no linked Auth account or the lookup fails, so a
   * hiccup in the lookup is never worse than before.
   */
  async getSignInEmail(authUserId: string | null | undefined, fallback: string): Promise<string> {
    if (!authUserId) return fallback;
    try {
      const { data, error } = await this.client.auth.admin.getUserById(authUserId);
      if (error || !data?.user?.email) return fallback;
      return data.user.email;
    } catch {
      return fallback;
    }
  }

  /**
   * Password sign-in that survives the contact email and the Auth email having drifted apart (see getSignInEmail).
   *
   * It tries the contact address FIRST, exactly as before, so the normal sign-in costs no extra round trip: an extra
   * Supabase call on every login pushed a slow connection closer to the browser's timeout. Only when that fails does it ask
   * Auth for its own address, and it tries again only if that address is genuinely different. A wrong password therefore
   * costs one extra lookup, and a mismatched account signs in instead of being locked out.
   */
  async signInWithPassword(authUserId: string | null | undefined, contactEmail: string, password: string) {
    const first = await this.getAnonClient().auth.signInWithPassword({ email: contactEmail, password });
    if (!first.error) return first;

    const authEmail = await this.getSignInEmail(authUserId, contactEmail);
    if (authEmail.trim().toLowerCase() === contactEmail.trim().toLowerCase()) return first;
    return this.getAnonClient().auth.signInWithPassword({ email: authEmail, password });
  }

  /**
   * Anon-key client for the password-grant sign-in call. Deliberately constructed fresh on every
   * call rather than cached as a singleton: GoTrueClient's internal auth lock is built for a
   * single browser tab, not dozens of concurrent server-side signInWithPassword calls sharing one
   * instance — under real concurrency (see Phase 11 stress test) a shared instance produced
   * spurious 401s for otherwise-correct credentials. `createClient()` does no I/O, so this is cheap.
   */
  getAnonClient(): SupabaseClient {
    return createClient(this.url, this.anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
}
