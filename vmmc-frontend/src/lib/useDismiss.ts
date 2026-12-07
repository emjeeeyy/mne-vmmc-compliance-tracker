'use client'

import { useEffect, type RefObject } from 'react'

/**
 * Closes an open header menu (the bell, the account menu, the tablet nav) the way people expect:
 *  - Escape closes it and puts focus back on the button that opened it, so a keyboard user is not dropped at the top of
 *    the page;
 *  - pressing anywhere outside closes it;
 *  - tabbing out of it closes it, so an open panel never stays over the page behind the person's focus.
 *
 * `container` must hold the button AND the menu, so pressing the button itself is not "outside" (its own click then
 * toggles the menu shut instead of closing and instantly reopening it).
 */
export function useDismiss(
  open: boolean,
  onClose: () => void,
  container: RefObject<HTMLElement | null>,
  trigger: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return
    const inside = (target: EventTarget | null) => target instanceof Node && Boolean(container.current?.contains(target))

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      onClose()
      trigger.current?.focus()
    }
    const onPress = (event: PointerEvent) => {
      if (!inside(event.target)) onClose()
    }
    const onFocus = (event: FocusEvent) => {
      if (!inside(event.target)) onClose()
    }

    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPress)
    document.addEventListener('focusin', onFocus)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPress)
      document.removeEventListener('focusin', onFocus)
    }
  }, [open, onClose, container, trigger])
}
