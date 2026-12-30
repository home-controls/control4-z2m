/** What a press request (`control4/request/press`) can ask of a device, and a made-up tap's timing. */

/** A button a press request can name. */
export interface PressTarget {
    /** The button's id in the device's own frames. */
    id: number;
    /** The device switches its own load from it, so a made-up press would leave that load as it is. */
    drivesLoad: boolean;
}

/** The gestures a press request takes. */
export const PRESS_GESTURES = ["tap"] as const;
/** A button whose let-go never arrived counts as held for this long. */
export const HELD_LOST_MS = 60_000;
/** A made-up tap's release comes this long after its press, as a finger's does. */
export const MADE_UP_RELEASE_MS = 100;
/** Its device count comes this long after the press, as a keypad's own does: later than the longest tap window. */
export const MADE_UP_COUNT_MS = 1_700;
