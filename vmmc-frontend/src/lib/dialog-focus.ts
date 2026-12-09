/** What counts as a control a person can reach with Tab. A disabled control and `tabindex="-1"` are left out on purpose. */
export const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

/**
 * What a key press does to the window it is pressed in: close it (Escape, unless a save is in flight), keep Tab inside it, or
 * nothing. A window with another window open on top of it (`suspended`) does nothing at all: the top window owns Escape and Tab,
 * and two windows both reacting to one key would close both, or fight over where focus goes.
 */
export function dialogKey(o: { key: string; busy: boolean; suspended: boolean }): 'close' | 'trap' | null {
  if (o.suspended) return null
  if (o.key === 'Escape') return o.busy ? null : 'close'
  if (o.key === 'Tab') return 'trap'
  return null
}

/**
 * Where Tab should land to keep the keyboard inside a window, or `null` to let the browser move on as usual.
 *
 * - Tab on the last control wraps to the first; Shift+Tab on the first (or on the window itself, where focus lands when it
 *   opens) wraps to the last.
 * - If focus was lost (the control it was on went away, for example a Back button on the next view), the next Tab pulls it back
 *   in, in the direction of travel, instead of letting it wander out into the page behind the window.
 * - A window with nothing to tab to keeps focus on itself.
 *
 * It only compares the values it is given, so it is tested without a browser; `useDialogFocus` supplies the real elements.
 */
export function tabTarget<T>(o: { items: readonly T[]; active: T | null; container: T; shiftKey: boolean; inside: boolean }): T | null {
  const { items, active, container, shiftKey, inside } = o
  if (items.length === 0) return container
  const first = items[0]
  const last = items[items.length - 1]
  if (!inside) return shiftKey ? last : first
  if (shiftKey && (active === first || active === container)) return last
  if (!shiftKey && active === last) return first
  return null
}
