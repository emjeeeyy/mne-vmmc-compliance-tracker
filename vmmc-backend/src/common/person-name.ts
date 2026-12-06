/**
 * What a person may set as their own name (Account Settings, `PATCH /me/profile`).
 *
 * Anyone signed in can change their own name, and that name is then shown to other people: in emails to the unit head and every
 * administrator (the escalation notice), in the screens, and in the CSV downloads. It used to need only one character, with no
 * upper limit and no check on what the characters were. The emails and the CSV export now neutralise what they are given, and
 * this is the front door: a name is trimmed, at most 100 characters, and cannot contain `<`, `>` or a control character
 * (a line break, a tab). Everything else is allowed on purpose: real names have apostrophes, hyphens, commas, full stops,
 * accents and non-Latin letters (O'Brien, Dela Cruz Jr., Muñoz, 李).
 *
 * The same rule is written in the frontend (`vmmc-frontend/src/lib/name.ts`) so the form can say so before sending; the two
 * repos share no code, so keep them equal by hand.
 */
export const MAX_NAME_LENGTH = 100;

/** `\p{Cc}` is every control character (line breaks, tabs, NUL, DEL). */
export const NAME_PATTERN = /^[^<>\p{Cc}]*$/u;

export const NAME_TOO_LONG_MESSAGE = `Your name can be at most ${MAX_NAME_LENGTH} characters.`;
export const NAME_BLANK_MESSAGE = 'Enter your name.';
export const NAME_CHARACTERS_MESSAGE =
  'Your name cannot contain < or > or line breaks.';

export const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
