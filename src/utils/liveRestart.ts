/**
 * When to start the recognizer again after a session ended on its own.
 *
 * A session that ran a while (the usual case: a time limit, an interruption)
 * restarts at once. One that ended almost immediately is a failure; repeated
 * failures back off, and after a few in a row live text is given up for this
 * recording rather than restarting the microphone forever.
 */

export interface RestartState {
    /** Sessions in a row that ended soon after starting. */
    fastFailures: number;
}

/** A session shorter than this counts as a failed start. */
export const FAST_FAILURE_MS = 2000;
export const MAX_FAST_FAILURES = 6;
/**
 * Before anything was heard in a recording, fewer failures are enough: a
 * language without an offline model on iOS fails every time, and each try
 * reconfigures the audio session under the recorder.
 */
export const MAX_FAST_FAILURES_UNHEARD = 3;
const QUICK_RESTART_MS = 150;
const MAX_BACKOFF_MS = 5000;

/**
 * @param sessionMs how long the session ran after it actually began (0 if it
 *   never began: a start that timed out is a failure, not a long session).
 * @param heardAnything whether this recording has had any result yet.
 */
export const nextRestart = (
    state: RestartState,
    sessionMs: number,
    heardAnything = true,
): { state: RestartState; delayMs: number | null } => {
    if (sessionMs >= FAST_FAILURE_MS) {
        return { state: { fastFailures: 0 }, delayMs: QUICK_RESTART_MS };
    }
    const fastFailures = state.fastFailures + 1;
    if (fastFailures >= (heardAnything ? MAX_FAST_FAILURES : MAX_FAST_FAILURES_UNHEARD)) {
        return { state: { fastFailures }, delayMs: null };
    }
    return {
        state: { fastFailures },
        delayMs: Math.min(MAX_BACKOFF_MS, 300 * 2 ** (fastFailures - 1)),
    };
};
