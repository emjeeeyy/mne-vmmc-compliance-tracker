/**
 * A box that used to offer its usual answers through the browser's own suggestion list (a `datalist`): the vaccine in the review
 * window, the vaccine and the type of exposure in the registry forms. That list is drawn by the browser in its own colours (dark in
 * Chrome on Windows), cannot be styled, and covered the fields beneath it. It is a dropdown of the usual answers plus "Other…" now,
 * which opens a text box for anything else, so it looks like every other dropdown and the field still takes any text.
 */

/** The value of the "Other…" entry. It cannot be mistaken for text a person types, so it is never sent. */
export const OTHER_CHOICE = '__other__'

const usual = (value: string, choices: readonly string[]) => choices.find((c) => c.toLowerCase() === value.trim().toLowerCase())

/** What the dropdown shows for the text behind it: nothing for an empty box, a usual answer by its name however it was typed, and
 * "Other" for any other text (an older record, a file import) or once the person has chosen "Other", even while its box is empty. */
export function choiceSelection(value: string, choices: readonly string[], chosenOther: boolean): string {
  if (chosenOther) return OTHER_CHOICE
  if (value.trim() === '') return ''
  return usual(value, choices) ?? OTHER_CHOICE
}

/** The text the box holds after a pick: a usual answer fills it, the empty choice empties it, and "Other" empties it unless it
 * already holds the person's own text (so picking "Other" twice does not lose what they typed). */
export function choiceAfterPick(pick: string, current: string, choices: readonly string[]): string {
  if (pick === '') return ''
  if (pick === OTHER_CHOICE) return usual(current, choices) ? '' : current
  return pick
}
