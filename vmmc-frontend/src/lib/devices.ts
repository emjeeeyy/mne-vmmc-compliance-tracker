/**
 * Profile → Signed-in Devices. The list is built from sign-ins: each time someone signs in, the server notes the browser and
 * system by name ("Chrome on Windows"). It is a history, not a set of live sessions, so removing a row only tidies the list.
 * It does not sign that browser out, and the row comes back the next time that browser signs in. The words on the screen say
 * exactly that (the window used to say "authenticate devices", and a Remove button implied it cut a device off).
 */
export const DEVICES_EXPLANATION =
  'Browsers and computers you have signed in from, shown by name. Removing one only takes it off this list: it does not sign that device out, and it returns to the list the next time it signs in. Every sign-in needs a code sent to your email.'

/** The badge on the most recent sign-in. It is the latest one, which is not always the device in your hand. */
export const DEVICE_LATEST_BADGE = 'Latest sign-in'

export const DEVICE_REMOVE_LABEL = 'Remove from list'

/** Shown when the server did not take a Remove: the row comes back, and without this the person would not know why. */
export const DEVICE_REMOVE_FAILED = 'That device could not be removed. Please try again.'

/** The spoken name of a Remove button: it keeps the visible words and adds which device. */
export function removeDeviceAriaLabel(deviceName: string): string {
  return `${DEVICE_REMOVE_LABEL}: ${deviceName}`
}
