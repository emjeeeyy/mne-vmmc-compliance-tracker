import { describe, expect, it } from 'vitest'
import { FOCUSABLE, tabTarget } from './dialog-focus'

// Plain strings stand in for the elements: the rule only compares them.
const WINDOW = 'window'
const ITEMS = ['close', 'name', 'save']

describe('tabTarget: where Tab should land to keep the keyboard inside a window', () => {
  it('lets the browser move on as usual in the middle of the window', () => {
    expect(tabTarget({ items: ITEMS, active: 'name', container: WINDOW, shiftKey: false, inside: true })).toBeNull()
    expect(tabTarget({ items: ITEMS, active: 'name', container: WINDOW, shiftKey: true, inside: true })).toBeNull()
  })

  it('Tab on the last control wraps to the first', () => {
    expect(tabTarget({ items: ITEMS, active: 'save', container: WINDOW, shiftKey: false, inside: true })).toBe('close')
  })

  it('Shift+Tab on the first control wraps to the last', () => {
    expect(tabTarget({ items: ITEMS, active: 'close', container: WINDOW, shiftKey: true, inside: true })).toBe('save')
  })

  it('Shift+Tab from the window itself (where focus lands when it opens) goes to the last control, not out of the window', () => {
    expect(tabTarget({ items: ITEMS, active: WINDOW, container: WINDOW, shiftKey: true, inside: true })).toBe('save')
  })

  it('Tab from the window itself is left to the browser, which goes to the first control', () => {
    expect(tabTarget({ items: ITEMS, active: WINDOW, container: WINDOW, shiftKey: false, inside: true })).toBeNull()
  })

  it('pulls focus back in when it was lost (the control it was on went away), in the direction of travel', () => {
    expect(tabTarget({ items: ITEMS, active: null, container: WINDOW, shiftKey: false, inside: false })).toBe('close')
    expect(tabTarget({ items: ITEMS, active: 'page-button', container: WINDOW, shiftKey: false, inside: false })).toBe('close')
    expect(tabTarget({ items: ITEMS, active: 'page-button', container: WINDOW, shiftKey: true, inside: false })).toBe('save')
  })

  it('a window with nothing to tab to keeps focus on itself', () => {
    expect(tabTarget({ items: [], active: WINDOW, container: WINDOW, shiftKey: false, inside: true })).toBe(WINDOW)
    expect(tabTarget({ items: [], active: null, container: WINDOW, shiftKey: true, inside: false })).toBe(WINDOW)
  })

  it('a window with one control keeps Tab and Shift+Tab on it', () => {
    expect(tabTarget({ items: ['ok'], active: 'ok', container: WINDOW, shiftKey: false, inside: true })).toBe('ok')
    expect(tabTarget({ items: ['ok'], active: 'ok', container: WINDOW, shiftKey: true, inside: true })).toBe('ok')
  })
})

describe('FOCUSABLE: what counts as a control a person can Tab to', () => {
  it('names links, enabled form controls and tabindex="0" elements, and leaves out disabled ones and tabindex="-1"', () => {
    for (const part of ['a[href]', 'button:not([disabled])', 'input:not([disabled])', 'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])']) {
      expect(FOCUSABLE).toContain(part)
    }
  })
})
