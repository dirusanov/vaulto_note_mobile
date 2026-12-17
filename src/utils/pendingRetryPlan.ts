/**
 * Which queued recordings the app transcribes on its own, outside the note
 * (services/pendingTranscriptionRetry), and how often it tries. Pure, no
 * imports besides types: tested under node.
 *
 * Only recordings that waited for the network (or were never tried / were
 * interrupted) go automatically. Used-up minutes and a missing speech model
 * need the person to do something, a server error gets a Retry button: those
 * stay for the note. Meetings (many parts, long uploads) and recordings meant
 * for a version other than the original are left to the note as well.
 */
import type { RecordingFailure } from './recordingStatus';

export type RetryJob = {
    noteId: string;
    recordingId: string;
    variantId: string;
    segments?: string[];
    failure?: RecordingFailure;
};

export type RetryBackoff = { attempts: number; nextAt: number };

/** Pauses after a failed background attempt (the last one repeats). */
export const BACKGROUND_RETRY_DELAYS_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000];
/** Pause between two recordings of one pass: one upload at a time, not a burst. */
export const BACKGROUND_RETRY_GAP_MS = 1500;

const AUTOMATIC: ReadonlySet<RecordingFailure | undefined> = new Set<RecordingFailure | undefined>([undefined, 'offline', 'network']);

/** Whether the app may transcribe this recording without the person asking. */
export const isBackgroundRetryable = (job: RetryJob): boolean =>
    AUTOMATIC.has(job.failure) && !(job.segments && job.segments.length > 0) && job.variantId === 'original';

/** The recordings to try now, in queue order, each once. */
export const selectBackgroundRetryJobs = <T extends RetryJob>(jobs: readonly T[], state: {
    now: number;
    backoff: ReadonlyMap<string, RetryBackoff>;
    /** Being transcribed (or claimed) elsewhere right now. */
    busyRecordingIds: ReadonlySet<string>;
    /** Open in an editor: that screen retries them itself. */
    openNoteIds: ReadonlySet<string>;
    /** Looked at this session and left for the note (protected, hidden, gone). */
    skippedRecordingIds?: ReadonlySet<string>;
}): T[] => {
    const seen = new Set<string>();
    return jobs.filter((job) => {
        if (seen.has(job.recordingId)) return false;
        seen.add(job.recordingId);
        if (!isBackgroundRetryable(job)) return false;
        if (state.busyRecordingIds.has(job.recordingId) || state.openNoteIds.has(job.noteId)) return false;
        if (state.skippedRecordingIds?.has(job.recordingId)) return false;
        const wait = state.backoff.get(job.recordingId);
        return !wait || wait.nextAt <= state.now;
    });
};

/** The pause after one more failed attempt. */
export const nextBackoff = (previous: RetryBackoff | undefined, now: number): RetryBackoff => {
    const attempts = (previous?.attempts ?? 0) + 1;
    const delay = BACKGROUND_RETRY_DELAYS_MS[Math.min(attempts, BACKGROUND_RETRY_DELAYS_MS.length) - 1];
    return { attempts, nextAt: now + delay };
};

/**
 * The network came back: recordings that only waited for it go at once. One
 * that failed on the way while online keeps its pause (the server may be down).
 */
export const clearOfflineBackoff = (backoff: Map<string, RetryBackoff>, jobs: readonly RetryJob[]): void => {
    for (const job of jobs) {
        if (job.failure === 'offline' || job.failure === undefined) backoff.delete(job.recordingId);
    }
};

/** Milliseconds until the next paused recording may go, or null when none waits. */
export const nextWakeDelay = (jobs: readonly RetryJob[], backoff: ReadonlyMap<string, RetryBackoff>, now: number): number | null => {
    let earliest: number | null = null;
    for (const job of jobs) {
        if (!isBackgroundRetryable(job)) continue;
        const wait = backoff.get(job.recordingId);
        if (!wait || wait.nextAt <= now) continue;
        earliest = earliest === null ? wait.nextAt : Math.min(earliest, wait.nextAt);
    }
    return earliest === null ? null : earliest - now;
};

export type AttemptOutcome =
    /** Text (or definite silence) came back. */
    | { kind: 'done' }
    /** Try this one again later; the rest of the pass goes on unless `stopPass`. */
    | { kind: 'later'; failure: RecordingFailure; stopPass: boolean }
    /** Left for the person (Retry in the note); with `stopPass` nothing else is tried now either. */
    | { kind: 'failed'; failure: RecordingFailure; stopPass: boolean }
    /** No permission to send audio to the cloud: nothing is tried, nothing is marked. */
    | { kind: 'noConsent' };

/** What one background attempt means for the queue and for the rest of the pass. */
export const classifyAttempt = (result: {
    success: boolean;
    cloudConsentMissing?: boolean;
    networkError: boolean;
    offline: boolean;
    limitOrAuth: boolean;
}): AttemptOutcome => {
    if (result.success) return { kind: 'done' };
    if (result.cloudConsentMissing) return { kind: 'noConsent' };
    // Minutes used up, a guest out of trial, an expired session: the same for
    // every recording, so the pass ends here.
    if (result.limitOrAuth) return { kind: 'failed', failure: 'limit', stopPass: true };
    if (result.offline) return { kind: 'later', failure: 'offline', stopPass: true };
    if (result.networkError) return { kind: 'later', failure: 'network', stopPass: true };
    return { kind: 'failed', failure: 'error', stopPass: false };
};

/**
 * Runs `task` one at a time: a call while it runs asks for exactly one more
 * run afterwards (a reconnect during a pass must not be lost, nor start a
 * second pass beside it).
 */
export const createSingleFlight = (task: () => Promise<void>) => {
    let running: Promise<void> | null = null;
    let again = false;
    const run = (): Promise<void> => {
        if (running) {
            again = true;
            return running;
        }
        running = (async () => {
            try {
                do {
                    again = false;
                    try {
                        await task();
                    } catch {
                        // The next trigger tries again.
                    }
                } while (again);
            } finally {
                running = null;
            }
        })();
        return running;
    };
    return { run, isRunning: () => running !== null };
};

/**
 * Claims on recordings: whoever holds one (a new recording's own flow, the
 * note's retry, the background pass) is the only one transcribing it.
 */
export const createRecordingLocks = () => {
    const held = new Set<string>();
    return {
        /** The release function, or null when someone else holds it. */
        tryLock: (recordingId: string): (() => void) | null => {
            if (held.has(recordingId)) return null;
            held.add(recordingId);
            let released = false;
            return () => {
                if (released) return;
                released = true;
                held.delete(recordingId);
            };
        },
        isLocked: (recordingId: string): boolean => held.has(recordingId),
        locked: (): ReadonlySet<string> => held,
    };
};
