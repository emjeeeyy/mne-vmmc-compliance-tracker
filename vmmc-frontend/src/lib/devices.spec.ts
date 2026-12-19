import { describe, expect, it } from 'vitest'
import { DEVICES_EXPLANATION, DEVICE_LATEST_BADGE, DEVICE_REMOVE_FAILED, DEVICE_REMOVE_LABEL, removeDeviceAriaLabel } from './devices'

describe('DEVICES_EXPLANATION', () => {
  it('says plainly that removing a device does not sign it out', () => {
    expect(DEVICES_EXPLANATION).toMatch(/does not sign that device out/i)
  })

  it('says the row returns when that browser signs in again, so a removal is not mistaken for a block', () => {
    expect(DEVICES_EXPLANATION).toMatch(/returns to the list the next time it signs in/i)
  })

  it('says every sign-in needs the emailed code (true for every account)', () => {
    expect(DEVICES_EXPLANATION).toMatch(/code sent to your email/i)
  })

  it('no longer claims to "authenticate" or "trust" devices', () => {
    expect(DEVICES_EXPLANATION).not.toMatch(/authenticate|trusted|block/i)
  })
})

describe('device labels', () => {
  it('calls the newest row "Latest sign-in", not "This Device" (it is the latest sign-in, not necessarily this browser)', () => {
    expect(DEVICE_LATEST_BADGE).toBe('Latest sign-in')
  })

  it('says "Remove from list", not a bare "Remove"', () => {
    expect(DEVICE_REMOVE_LABEL).toBe('Remove from list')
  })

  it('keeps the visible words inside the spoken name and adds the device', () => {
    const spoken = removeDeviceAriaLabel('Chrome on Windows')
    expect(spoken).toContain(DEVICE_REMOVE_LABEL)
    expect(spoken).toContain('Chrome on Windows')
  })
})

describe('DEVICE_REMOVE_FAILED', () => {
  it('says the device was not removed and what to do, in plain words', () => {
    expect(DEVICE_REMOVE_FAILED).toMatch(/could not be removed/i)
    expect(DEVICE_REMOVE_FAILED).toMatch(/try again/i)
  })
})
