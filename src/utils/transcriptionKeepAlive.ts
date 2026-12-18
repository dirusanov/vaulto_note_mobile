/**
 * When to hold the Android foreground service that keeps a long transcription
 * alive with the app in the background (services/transcriptionForeground.ts).
 *
 * Holders are counted: a cloud upload that falls back to the phone's model, or
 * recordings queued behind each other, share one service, which starts with the
 * first holder and stops after the last. Native calls run one after another, so
 * a stop never overtakes its start. Nothing here may fail a transcription: a
 * missing module or a refused start just means no protection.
 *
 * A start can be refused (Android 12+ allows none from the background): the
 * work goes on unprotected, `onRefused` listeners hear of it (the note is marked
 * for a retry should the process die), and `retryStart` tries again once the
 * app is back in front.
 */

export type KeepAliveNative = {
    /** progress: 0-100, or null while the amount of work is unknown. Resolves false when refused. */
    start: (progress: number | null) => Promise<boolean | void> | boolean | void;
    update: (progress: number | null) => Promise<unknown> | unknown;
    stop: () => Promise<unknown> | unknown;
};

export type KeepAliveHold = {
    /** Whisper's progress, 0-100; repeated or out-of-range values are fine. */
    progress: (percent: number) => void;
    /** Idempotent. */
    release: () => void;
};

/**
 * A recording this long (seconds) is held from the moment it is saved, before
 * any copying, conversion or model loading, so the service starts while the app
 * is still in front. Shorter ones are held only around on-device Whisper and
 * long uploads (Android 12+ delays FGS notifications by ~10 s anyway).
 */
export const RECORDING_KEEP_ALIVE_SECONDS = 30;

export const shouldKeepAliveForRecording = (durationSeconds: number | undefined | null): boolean =>
    typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds >= RECORDING_KEEP_ALIVE_SECONDS;

/**
 * A shared file is held from the moment it arrives (its length is not known
 * yet); once its length is read, a short one lets go at once, like a short
 * recording. Unknown length (0, unreadable) keeps the hold: it may be long.
 */
export const shouldKeepAliveForSharedAudio = (durationSeconds: number | undefined | null): boolean =>
    !(typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0)
    || shouldKeepAliveForRecording(durationSeconds);

/** Uploads smaller than this finish in seconds; no notification for them (~2 min of speech). */
export const CLOUD_UPLOAD_KEEP_ALIVE_BYTES = 1_000_000;

export const shouldKeepAliveForUpload = (sizeBytes: number | undefined | null): boolean =>
    typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) && sizeBytes >= CLOUD_UPLOAD_KEEP_ALIVE_BYTES;

/** Whole percent 0-100, or null for anything unusable. */
export const normalizePercent = (value: number): number | null =>
    Number.isFinite(value) ? Math.min(100, Math.max(0, Math.floor(value))) : null;

export const createTranscriptionKeepAlive = (getNative: () => KeepAliveNative | null) => {
    let holders = 0;
    let running = false;
    /** The last start was refused (or threw) while someone still holds. */
    let refused = false;
    let shownPercent: number | null = null;
    let chain: Promise<void> = Promise.resolve();
    const refusedListeners = new Set<() => void>();

    const notifyRefused = () => {
        for (const listener of [...refusedListeners]) {
            try { listener(); } catch { /* a listener never breaks the chain */ }
        }
    };

    const tryStart = async () => {
        const native = getNative();
        if (!native) return;
        let started = false;
        try {
            started = (await native.start(shownPercent)) !== false;
        } catch {
            started = false;
        }
        running = started;
        refused = !started;
        if (refused) notifyRefused();
    };

    const enqueue = (step: () => Promise<void> | void): Promise<void> => {
        chain = chain.then(step).catch(() => undefined);
        return chain;
    };

    const acquire = (): KeepAliveHold => {
        holders += 1;
        if (holders === 1) {
            shownPercent = null;
            void enqueue(async () => {
                // Released before the start got its turn: nothing to protect.
                if (holders === 0 || running) return;
                await tryStart();
            });
        }

        let released = false;
        return {
            progress: (percent) => {
                if (released) return;
                const next = normalizePercent(percent);
                if (next === null || next === shownPercent) return;
                shownPercent = next;
                void enqueue(async () => {
                    if (!running || holders === 0) return;
                    await getNative()?.update(next);
                });
            },
            release: () => {
                if (released) return;
                released = true;
                holders = Math.max(0, holders - 1);
                if (holders > 0) return;
                void enqueue(async () => {
                    // Someone acquired again meanwhile: keep the service.
                    if (holders > 0) return;
                    refused = false;
                    if (!running) return;
                    running = false;
                    shownPercent = null;
                    await getNative()?.stop();
                });
            },
        };
    };

    /** Holds the service for the length of `task`, released however it ends. */
    const run = async <T>(task: (progress: KeepAliveHold['progress']) => Promise<T>): Promise<T> => {
        const hold = acquire();
        try {
            return await task(hold.progress);
        } finally {
            hold.release();
        }
    };

    /** The app is back in front: a start refused in the background is allowed now. */
    const retryStart = (): Promise<void> => enqueue(async () => {
        if (holders === 0 || running || !refused) return;
        await tryStart();
    });

    /**
     * Called when a start is refused; at once (asynchronously) if the current one
     * already was. Returns the unsubscribe.
     */
    const onRefused = (listener: () => void): (() => void) => {
        refusedListeners.add(listener);
        if (refused && holders > 0) {
            void Promise.resolve().then(() => {
                if (refusedListeners.has(listener)) listener();
            });
        }
        return () => { refusedListeners.delete(listener); };
    };

    return {
        acquire,
        run,
        retryStart,
        onRefused,
        isRefused: () => refused && holders > 0,
        /** Resolves once every queued native call has run (tests). */
        settled: () => chain,
        isRunning: () => running,
        holders: () => holders,
    };
};

/** A note whose transcription ran unprotected and may have died with the process. */
export type TranscriptionResumeMarker = { userId: string; noteId: string; at: number };

/** Older marks are dropped: the user has long moved on. */
export const TRANSCRIPTION_RESUME_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const parseResumeMarker = (raw: string | null): TranscriptionResumeMarker | null => {
    if (!raw) return null;
    try {
        const value = JSON.parse(raw);
        return value && typeof value.userId === 'string' && typeof value.noteId === 'string' && typeof value.at === 'number'
            ? { userId: value.userId, noteId: value.noteId, at: value.at }
            : null;
    } catch {
        return null;
    }
};

/**
 * Back in the app: the note whose pending recording the background retry
 * should take up again at once, or null. Not while the work is
 * still alive in this process, not for another account, a gone or locked note,
 * a hidden one, a note already on screen, or one with nothing left pending.
 */
export const noteToResume = (
    marker: TranscriptionResumeMarker | null,
    context: {
        now: number;
        userId: string | null;
        workInFlight: boolean;
        hasPendingJob: boolean;
        note: { deleted?: boolean; pending_delete?: boolean; locked?: boolean; privacy?: string } | null | undefined;
        openNoteId: string | null;
    },
): string | null => {
    if (!marker || context.workInFlight) return null;
    if (context.now - marker.at > TRANSCRIPTION_RESUME_MAX_AGE_MS || marker.at > context.now + 60_000) return null;
    if (!context.userId || context.userId !== marker.userId || !context.hasPendingJob) return null;
    const note = context.note;
    if (!note || note.deleted || note.pending_delete || note.locked || note.privacy === 'hidden') return null;
    if (context.openNoteId === marker.noteId) return null;
    return marker.noteId;
};
