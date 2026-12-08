/** SCAN_PAUSED=true switches the compliance scan off altogether: nothing runs and nothing automatic is sent, by itself or
 * from the button. For the launch, until this year's exams are in (the paper's section 3.7: check the APE dates, then
 * turn the alerts on). Read loosely, because a safety switch that "True" did not switch would be worse than none. */
export const isScanPaused = (value: string | undefined): boolean => value?.trim().toLowerCase() === 'true';
