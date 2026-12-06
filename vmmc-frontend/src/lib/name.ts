/**
 * What a person may set as their own name in Account Settings. The same rule the server enforces
 * (`vmmc-backend/src/common/person-name.ts`); the two repos share no code, so keep them equal by hand. Checking here only lets
 * the form say so before anything is sent: the server still decides.
 *
 * A name is trimmed, at most 100 characters, and cannot contain `<`, `>` or a control character (a line break, a tab). Other
 * characters are fine on purpose: apostrophes, hyphens, commas, full stops, accents and non-Latin letters are all in real names.
 */
export const MAX_NAME_LENGTH = 100

export function hasForbiddenCharacter(name: string): boolean {
  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0
    // C0 controls (0 to 31), DEL and the C1 controls (127 to 159) are the Unicode "Cc" class.
    if (ch === '<' || ch === '>' || code < 32 || (code >= 127 && code <= 159)) return true
  }
  return false
}

/** The problem with a typed name, in words for the person, or null when it is fine. */
export function displayNameError(raw: string): string | null {
  const name = raw.trim()
  if (name.length === 0) return 'Enter your name.'
  if (name.length > MAX_NAME_LENGTH) return `Your name can be at most ${MAX_NAME_LENGTH} characters.`
  if (hasForbiddenCharacter(name)) return 'Your name cannot contain < or > or line breaks.'
  return null
}
