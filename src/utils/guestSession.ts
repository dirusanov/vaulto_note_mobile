/**
 * One guest session attempt at a time, shared by everyone who needs it.
 *
 * A new guest gets its session in the background at first launch (AuthContext),
 * and the server may first ask the app to confirm itself with Google Play. A
 * recording finished before that used to poll for a token for up to 30 s and
 * then end without text and without a word. Now the transcription joins the
 * attempt already on its way (or starts one) and, if none succeeds in time,
 * fails with `guest_session_unavailable`: the editor keeps the audio, says so
 * and tries again.
 *
 * Pure (no React Native imports), so the order and timing run under node tests.
 */

export const GUEST_SESSION_UNAVAILABLE = 'guest_session_unavailable';

export class GuestSessionUnavailableError extends Error {
    constructor() {
        super(GUEST_SESSION_UNAVAILABLE);
        this.name = 'GuestSessionUnavailableError';
    }
}

export const isGuestSessionUnavailable = (error: unknown): boolean => {
    if (error === GUEST_SESSION_UNAVAILABLE) return true;
    const e = error as { name?: unknown; message?: unknown } | null;
    return e?.name === 'GuestSessionUnavailableError' || e?.message === GUEST_SESSION_UNAVAILABLE;
};

/** Starts (or joins) a guest session attempt; resolves true once a session exists. */
type Starter = () => Promise<boolean>;

let starter: Starter | null = null;
let inFlight: Promise<boolean> | null = null;

/** AuthContext registers how a guest session is made; returns the unregister function. */
export const registerGuestSessionStarter = (fn: Starter): (() => void) => {
    starter = fn;
    return () => {
        if (starter === fn) starter = null;
    };
};

/** The attempt already on its way, or a new one. Never throws. */
export const ensureGuestSession = (): Promise<boolean> => {
    if (inFlight) return inFlight;
    const start = starter;
    if (!start) return Promise.resolve(false);
    const attempt = (async () => {
        try {
            return await start();
        } catch {
            return false;
        }
    })();
    inFlight = attempt;
    void attempt.finally(() => {
        if (inFlight === attempt) inFlight = null;
    });
    return attempt;
};

/** Whether an attempt is running right now. */
export const isGuestSessionPending = (): boolean => inFlight !== null;

/**
 * Waits for the attempt (joining or starting one) at most `timeoutMs`.
 * Resolves false on a failed attempt at once, not after the full wait.
 */
export const waitForGuestSession = (timeoutMs: number): Promise<boolean> => {
    if (timeoutMs <= 0) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), timeoutMs);
        void ensureGuestSession().then((ok) => {
            clearTimeout(timer);
            resolve(ok);
        });
    });
};

/**
 * Pauses before the next background attempt after a failed one while online
 * (a server hiccup, a timeout): soon at first, then rarer, then stop and wait
 * for the network to come back, the app to return to the front, or a recording.
 */
export const GUEST_SESSION_RETRY_DELAYS_MS = [3000, 10000, 30000, 60000];
export const guestSessionRetryDelay = (failedAttempts: number): number | null =>
    failedAttempts >= 1 && failedAttempts <= GUEST_SESSION_RETRY_DELAYS_MS.length
        ? GUEST_SESSION_RETRY_DELAYS_MS[failedAttempts - 1]
        : null;

/** For tests: forget the starter and any attempt. */
export const resetGuestSessionForTests = () => {
    starter = null;
    inFlight = null;
};
