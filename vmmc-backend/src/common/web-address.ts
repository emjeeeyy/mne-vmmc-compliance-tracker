/**
 * Where an email button sends people: APP_URL if set, else CORS_ORIGIN (the website allowed to call this API).
 *
 * The two differ on a developer's computer, which allows only its own local website but still emails real people, who
 * can only open the live one. A value pasted into a host's settings form can also carry a line break, space or slash
 * on the end, and any of those turns a button into a link to a page that does not exist.
 */
export function emailLinkAddress(
  appUrl: string | undefined,
  corsOrigin: string | undefined,
): string {
  const clean = (value: string | undefined) =>
    (value ?? '').trim().replace(/\/+$/, '');
  return clean(appUrl) || clean(corsOrigin) || 'http://localhost:3000';
}
