import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REMEMBERED_ID_KEY, forgetId, readRememberedId, rememberId, saveOrForgetId } from './remembered-id'

function stubStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  const store = {
    getItem: vi.fn((k: string) => (data.has(k) ? data.get(k)! : null)),
    setItem: vi.fn((k: string, v: string) => { data.set(k, v) }),
    removeItem: vi.fn((k: string) => { data.delete(k) }),
  }
  vi.stubGlobal('localStorage', store)
  return { data, store }
}

beforeEach(() => { stubStorage() })
afterEach(() => { vi.unstubAllGlobals() })

describe('readRememberedId', () => {
  it('is empty when nothing was remembered', () => {
    expect(readRememberedId()).toBe('')
  })

  it('returns the remembered ID', () => {
    stubStorage({ [REMEMBERED_ID_KEY]: 'VMMC-25-0024' })
    expect(readRememberedId()).toBe('VMMC-25-0024')
  })

  it('ignores a value that is not shaped like an employee ID, so nothing odd is ever put into the form', () => {
    stubStorage({ [REMEMBERED_ID_KEY]: '<script>alert(1)</script>' })
    expect(readRememberedId()).toBe('')
    stubStorage({ [REMEMBERED_ID_KEY]: 'a'.repeat(100) })
    expect(readRememberedId()).toBe('')
  })

  it('is empty, not an error, when the browser refuses storage (private mode, blocked cookies)', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied') } })
    expect(readRememberedId()).toBe('')
  })

  it('is empty where there is no storage at all (server render)', () => {
    vi.unstubAllGlobals()
    expect(readRememberedId()).toBe('')
  })
})

describe('rememberId', () => {
  it('stores the ID, trimmed', () => {
    const { data } = stubStorage()
    rememberId('  VMMC-25-0024 ')
    expect(data.get(REMEMBERED_ID_KEY)).toBe('VMMC-25-0024')
  })

  it('stores nothing for something that is not an employee ID', () => {
    const { data } = stubStorage()
    rememberId('hello world')
    rememberId('')
    expect(data.size).toBe(0)
  })

  it('does not throw when storage refuses the write', () => {
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('quota') } })
    expect(() => rememberId('VMMC-25-0024')).not.toThrow()
  })
})

describe('forgetId', () => {
  it('removes the remembered ID', () => {
    const { data } = stubStorage({ [REMEMBERED_ID_KEY]: 'VMMC-25-0024' })
    forgetId()
    expect(data.has(REMEMBERED_ID_KEY)).toBe(false)
  })

  it('does not throw when storage refuses', () => {
    vi.stubGlobal('localStorage', { removeItem: () => { throw new Error('denied') } })
    expect(() => forgetId()).not.toThrow()
  })
})

describe('saveOrForgetId (after a successful sign-in)', () => {
  it('remembers the ID when the box was ticked', () => {
    const { data } = stubStorage()
    saveOrForgetId(true, 'VMMC-25-0024')
    expect(data.get(REMEMBERED_ID_KEY)).toBe('VMMC-25-0024')
  })

  it('forgets a remembered ID when the box was left unticked, so unticking really turns it off', () => {
    const { data } = stubStorage({ [REMEMBERED_ID_KEY]: 'VMMC-25-0024' })
    saveOrForgetId(false, 'VMMC-25-0024')
    expect(data.has(REMEMBERED_ID_KEY)).toBe(false)
  })

  it('never stores anything but the ID: no password, no token', () => {
    const { data } = stubStorage()
    saveOrForgetId(true, 'VMMC-25-0024')
    expect([...data.keys()]).toEqual([REMEMBERED_ID_KEY])
    expect([...data.values()]).toEqual(['VMMC-25-0024'])
  })
})
