/**
 * Whether the interactive API documentation (Swagger at /api/docs) and its openapi.json copy are published.
 *
 * Found in the 3 Dec 2026 review: /api/docs was served on the live site, handing anyone a complete map of every route, field
 * name and rule. It stays on for development and tests, and is off wherever NODE_ENV is "production". The session cookie
 * already depends on the same value (it is only marked Secure in production, auth.controller.ts), so a host that has the
 * sign-in working has it set.
 */
export function apiDocsEnabled(nodeEnv: string | undefined): boolean {
  return (nodeEnv ?? '').trim().toLowerCase() !== 'production';
}
