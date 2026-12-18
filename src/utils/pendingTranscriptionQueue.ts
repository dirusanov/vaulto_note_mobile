/**
 * Rules of the background worker that transcribes recordings left in the
 * pending queue (services/pendingTranscriptionWorker.ts): which job goes next,
 * which notes it may touch, who owns a note at a time, and how long a failed
 * job waits. Pure: no React Native, so node tests cover it.
 */

export type QueuedJob = { noteId: string; recordingId: string; awaitingAgent?: boolean };

export type QueueNote = {
    deleted?: boolean;
    pending_delete?: boolean;
    locked?: boolean;
    privacy?: string;
    reset_archived?: boolean;
};

/**
 * A note the worker may write into with no screen open: the current account's,
 * present, readable (not locked for lack of a key), not hidden, not on its way
 * out and not a local archive left after a vault reset.
 */
export const isNoteOpenToWorker = (note: QueueNote | null | undefined): boolean =>
    !!note && !note.deleted && !note.pending_delete && !note.locked
    && note.privacy !== 'hidden' && !note.reset_archived;

export const jobKey = (job: { noteId: string; recordingId: string }): string =>
    JSON.stringify([job.noteId, job.recordingId]);

/**
 * Waits after the 1st, 2nd... failure of the same job. A job never runs again
 * before its wait is over, whatever triggers the worker (a return to the app,
 * the network coming back), so a failing one cannot loop.
 */
export const BACKOFF_STEPS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];

export const backoffDelay = (failures: number): number =>
    failures <= 0 ? 0 : BACKOFF_STEPS_MS[Math.min(failures, BACKOFF_STEPS_MS.length) - 1];

export type BackoffEntry = { failures: number; until: number };

export const createBackoff = () => {
    const entries = new Map<string, BackoffEntry>();
    return {
        fail: (key: string, now: number): BackoffEntry => {
            const failures = (entries.get(key)?.failures ?? 0) + 1;
            const entry = { failures, until: now + backoffDelay(failures) };
            entries.set(key, entry);
            return entry;
        },
        succeed: (key: string) => { entries.delete(key); },
        /** The job may run now (its wait is over, or it never failed). */
        isReady: (key: string, now: number): boolean => (entries.get(key)?.until ?? 0) <= now,
        /** The wait ends now (the work was interrupted, not failed); the count stays. */
        expire: (predicate: (key: string) => boolean) => {
            for (const [key, entry] of entries) if (predicate(key)) entries.set(key, { ...entry, until: 0 });
        },
        get: (key: string): BackoffEntry | undefined => entries.get(key),
        clear: () => entries.clear(),
    };
};

export type Backoff = ReturnType<typeof createBackoff>;

/**
 * The next job to transcribe, in queue order, or null. Skipped: jobs waiting
 * for the note screen (an agent command to run there), notes the worker may not
 * touch, notes owned by an open screen or already being worked on, and jobs
 * still waiting after a failure.
 */
export const pickNextJob = <J extends QueuedJob>(
    jobs: J[],
    context: {
        now: number;
        getNote: (noteId: string) => QueueNote | null | undefined;
        isNoteBusy: (noteId: string) => boolean;
        backoff: Pick<Backoff, 'isReady'>;
    },
): J | null => {
    for (const job of jobs) {
        if (job.awaitingAgent) continue;
        if (!isNoteOpenToWorker(context.getNote(job.noteId))) continue;
        if (context.isNoteBusy(job.noteId)) continue;
        if (!context.backoff.isReady(jobKey(job), context.now)) continue;
        return job;
    }
    return null;
};

/** In how long the earliest job now held back by a failure becomes ready again (ms), or null. */
export const nextWakeDelay = (
    jobs: QueuedJob[],
    context: { now: number; getNote: (noteId: string) => QueueNote | null | undefined; backoff: Pick<Backoff, 'get'> },
): number | null => {
    let earliest: number | null = null;
    for (const job of jobs) {
        if (job.awaitingAgent || !isNoteOpenToWorker(context.getNote(job.noteId))) continue;
        const until = context.backoff.get(jobKey(job))?.until ?? 0;
        if (until <= context.now) continue;
        if (earliest === null || until < earliest) earliest = until;
    }
    return earliest === null ? null : earliest - context.now;
};

/**
 * Who works on a note's pending recordings: an open note screen (or a recording
 * flow it started, which may outlive the screen) or the background worker,
 * never both. Screens are counted (the same note can be on the stack twice);
 * the worker takes a note only when no screen has it.
 */
export const createNoteClaims = () => {
    const screens = new Map<string, number>();
    const worker = new Set<string>();
    const workerReleased = new Set<(noteId: string) => void>();
    const screenReleased = new Set<(noteId: string) => void>();
    const emit = (listeners: Set<(noteId: string) => void>, noteId: string) => {
        for (const listener of [...listeners]) {
            try { listener(noteId); } catch { /* a listener never breaks a release */ }
        }
    };

    return {
        /** A screen (or a flow of it) works on the note until the returned release. */
        claimForScreen: (noteId: string): (() => void) => {
            screens.set(noteId, (screens.get(noteId) ?? 0) + 1);
            let released = false;
            return () => {
                if (released) return;
                released = true;
                const left = (screens.get(noteId) ?? 1) - 1;
                if (left > 0) screens.set(noteId, left);
                else {
                    screens.delete(noteId);
                    emit(screenReleased, noteId);
                }
            };
        },
        /** The worker's claim, or null when a screen or the worker already has the note. */
        tryClaimForWorker: (noteId: string): (() => void) | null => {
            if (screens.has(noteId) || worker.has(noteId)) return null;
            worker.add(noteId);
            let released = false;
            return () => {
                if (released) return;
                released = true;
                worker.delete(noteId);
                emit(workerReleased, noteId);
            };
        },
        isOnScreen: (noteId: string): boolean => screens.has(noteId),
        isWorkerOn: (noteId: string): boolean => worker.has(noteId),
        isBusy: (noteId: string): boolean => screens.has(noteId) || worker.has(noteId),
        onWorkerReleased: (listener: (noteId: string) => void): (() => void) => {
            workerReleased.add(listener);
            return () => { workerReleased.delete(listener); };
        },
        onScreenReleased: (listener: (noteId: string) => void): (() => void) => {
            screenReleased.add(listener);
            return () => { screenReleased.delete(listener); };
        },
    };
};

export type NoteClaims = ReturnType<typeof createNoteClaims>;

/**
 * What a background transcription does with its text: `insert` it into the
 * note as dictation, or, when it may be a voice command ("make it a
 * checklist") that only the note screen can run, `defer` it to the screen with
 * the transcript kept on the recording. Meetings and dictation-only recordings
 * are always inserted; so is everything when no agent is available.
 */
export const backgroundTextAction = (job: { micMode?: string; segments?: string[] }, options: {
    agentAvailable: boolean;
    looksLikeCommand: boolean;
}): 'insert' | 'defer' => {
    if (job.segments?.length || job.micMode === 'force_text') return 'insert';
    return options.agentAvailable && options.looksLikeCommand ? 'defer' : 'insert';
};
