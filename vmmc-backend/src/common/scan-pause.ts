/** SCAN_PAUSED=true switches the compliance scan off altogether: nothing runs and nothing automatic is sent, by itself or
 * from the button. For the launch, until this year's exams are in (the paper's section 3.7: check the APE dates, then
 * turn the alerts on). Read loosely, because a safety switch that "True" did not switch would be worse than none. */
export const isScanPaused = (value: string | undefined): boolean => value?.trim().toLowerCase() === 'true';

/** SCAN_CATCH_UP=true lets the hosted server run a missed scan when it starts, and counts as "run by itself" on a copy that is not
 * NODE_ENV=production. Read as loosely as SCAN_PAUSED: a form on the host can add a space or a line break to a pasted value (it has
 * before), and a switch that stayed off without a word would leave a restart around 8 a.m. with no scan that day. Anything but
 * "true" is still off, so a developer's copy never starts texting staff by accident. */
export const isCatchUpOn = (value: string | undefined): boolean => value?.trim().toLowerCase() === 'true';
