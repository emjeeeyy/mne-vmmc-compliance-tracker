import { UnauthorizedException } from '@nestjs/common';

/** Sent with a 401 that means "this sign-in no longer works" (no token, an expired or unknown one, an account made inactive).
 * The website signs the person out and sends them to the sign-in page when it sees it. A 401 that is only about a wrong
 * value the person typed (the current password when changing it) has no code, so it never signs anyone out. */
export const SESSION_ENDED_CODE = 'SESSION_ENDED';

export function sessionEnded(message: string): UnauthorizedException {
  return new UnauthorizedException({ message, code: SESSION_ENDED_CODE });
}
