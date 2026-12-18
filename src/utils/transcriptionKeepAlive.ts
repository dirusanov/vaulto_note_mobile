/**
 * When to hold the Android foreground service that keeps a long transcription
 * alive with the app in the background (services/transcriptionForeground.ts).
 *
 * Holders are counted: a cloud upload that falls back to the phone's model, or
 * recordings queued behind each other, share one service, which starts with the
 * first holder and stops after the last. Native calls run one after another, so
 * a stop never overtakes its start. Nothing here may fail a transcription: a
 * missing module or a refused start just means no protection.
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
    let shownPercent: number | null = null;
    let chain: Promise<void> = Promise.resolve();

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
                const native = getNative();
                if (!native) return;
                running = (await native.start(null)) !== false;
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
                    if (holders > 0 || !running) return;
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

    return {
        acquire,
        run,
        /** Resolves once every queued native call has run (tests). */
        settled: () => chain,
        isRunning: () => running,
        holders: () => holders,
    };
};
