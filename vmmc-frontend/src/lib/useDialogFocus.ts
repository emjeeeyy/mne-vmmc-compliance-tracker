import { useEffect, useRef, type RefObject } from 'react'
import { FOCUSABLE, tabTarget } from './dialog-focus'

/**
 * The keyboard half of a window (`role="dialog" aria-modal`), in one place so every window behaves the same:
 *
 * - when it opens, focus moves onto the window itself (not a field: focusing a text box scrolls it into view and, on a phone,
 *   raises the keyboard), so a screen reader starts reading at its title;
 * - Tab and Shift+Tab stay inside it (see `tabTarget`);
 * - Escape closes it, unless `busy` (a save is in flight);
 * - when it closes, focus goes back to whatever opened it, or to the page's main area if that control is gone;
 * - if `contentKey` changes while it is open (the window shows another view), focus returns to the window, because the control
 *   that was focused has usually just been replaced.
 *
 * Put the returned ref on the element with `role="dialog"` and `tabIndex={-1}`. A window that mounts only while it is open
 * leaves `open` at its default; one that stays mounted passes `open`.
 */
export function useDialogFocus<T extends HTMLElement = HTMLDivElement>({ open = true, onClose, busy = false, contentKey }: { open?: boolean; onClose: () => void; busy?: boolean; contentKey?: string }): RefObject<T | null> {
  const ref = useRef<T>(null)
  // The newest callbacks, read from the key handler, so a new function each render never re-runs the "move focus in" effect.
  const onCloseRef = useRef(onClose)
  const busyRef = useRef(busy)
  useEffect(() => {
    onCloseRef.current = onClose
    busyRef.current = busy
  })

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ref.current?.focus({ preventScroll: true })
    return () => {
      if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true })
      else document.getElementById('main-content')?.focus({ preventScroll: true })
    }
  }, [open])

  const lastKey = useRef(contentKey)
  useEffect(() => {
    if (lastKey.current === contentKey) return
    lastKey.current = contentKey
    if (open) ref.current?.focus({ preventScroll: true })
  }, [open, contentKey])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!busyRef.current) onCloseRef.current()
        return
      }
      const dialog = ref.current
      if (e.key !== 'Tab' || !dialog) return
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null)
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const target = tabTarget({ items, active, container: dialog, shiftKey: e.shiftKey, inside: !!active && dialog.contains(active) })
      if (target) {
        e.preventDefault()
        target.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  return ref
}
