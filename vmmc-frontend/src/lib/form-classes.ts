/**
 * The class for every text box, dropdown and text area whose look is set inline: it draws a visible green focus ring for the
 * keyboard (`focus-visible`), and darkens the placeholder to meet WCAG AA contrast. A field with `outline: 'none'` and no
 * replacement shows a keyboard user nothing (WCAG 2.4.7).
 *
 * Two traps, both found on 9 December 2026:
 * - The inline style must NOT also set `outline`: an inline value beats this class (FRONTEND_STANDARDS.md §2).
 * - Do NOT add Tailwind's `outline-none` / `outline-hidden` next to `focus-visible:outline-2`. In Tailwind v4 those set the
 *   outline STYLE to `none`, and `outline-2` takes its style from the same variable, so the ring gets its colour, width and
 *   offset and is still never drawn. (The first version of this class, copied from Upload.tsx, had exactly that flaw.)
 *   The browser's own focus ring is replaced by this one on focus, so nothing needs switching off first.
 */
export const formInputClass = 'placeholder:text-[#767676] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#006042]'
