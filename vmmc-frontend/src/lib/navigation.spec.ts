import { describe, expect, it } from 'vitest'
import { isActivePath } from './navigation'

describe('isActivePath — which header link is marked as the current page', () => {
  it('marks the page itself', () => {
    expect(isActivePath('/dashboard', '/dashboard')).toBe(true)
  })

  it('does not mark a different page', () => {
    expect(isActivePath('/upload', '/dashboard')).toBe(false)
  })

  it('marks the link of a page that contains the current one (a sub-page keeps its section marked)', () => {
    expect(isActivePath('/compliance/VMMC-25-0024', '/compliance')).toBe(true)
  })

  it('does not treat a page whose name only starts the same way as a sub-page', () => {
    expect(isActivePath('/profile-photo', '/profile')).toBe(false)
    expect(isActivePath('/uploads', '/upload')).toBe(false)
  })

  it('marks nothing while the path is not known yet', () => {
    expect(isActivePath(null, '/dashboard')).toBe(false)
    expect(isActivePath(undefined, '/dashboard')).toBe(false)
    expect(isActivePath('', '/dashboard')).toBe(false)
  })
})
