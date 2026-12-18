/**
 * The phone's speech model runs one job at a time (services/LocalWhisperService
 * queues them). A job the app started on its own (the background retry of
 * queued recordings) must never keep the person waiting: it starts only when
 * the model is idle, and gives way as soon as anything else wants the model
 * (a recording made now, dictation, the local AI model, which does not fit in
 * memory next to it). Giving way stops Whisper (whisper.rn abort) and fails the
 * job with LOCAL_WHISPER_YIELDED; the recording stays queued and is tried later.
 * Pure: tested under node.
 */

export const LOCAL_WHISPER_YIELDED = 'local_whisper_yielded';

export type BackgroundTicket = {
    /** Asked to give way: stop as soon as possible. */
    yielded: () => boolean;
    /** The running Whisper call's stop; called at once if already asked to give way. */
    setStop: (stop: (() => unknown) | null) => void;
    /** Idempotent. */
    end: () => void;
};

export const createWhisperPriority = () => {
    /** Jobs the person is waiting for, queued or running. */
    let foreground = 0;
    let background: {
        yielded: boolean;
        stop: (() => unknown) | null;
        done: Promise<void>;
        finish: () => void;
    } | null = null;

    const callStop = (stop: (() => unknown) | null) => {
        if (!stop) return;
        try {
            void Promise.resolve(stop()).catch(() => undefined);
        } catch {
            // Already finished: nothing to stop.
        }
    };

    /** Asks a background job (if any) to give way; resolves once it is gone. */
    const yieldBackground = (): Promise<void> => {
        const job = background;
        if (!job) return Promise.resolve();
        if (!job.yielded) {
            job.yielded = true;
            callStop(job.stop);
        }
        return job.done;
    };

    return {
        /** Someone or something the person is waiting for wants the model. */
        beginForeground: (): (() => void) => {
            foreground += 1;
            void yieldBackground();
            let ended = false;
            return () => {
                if (ended) return;
                ended = true;
                foreground = Math.max(0, foreground - 1);
            };
        },
        /** A job of the app's own: null when the model is in use or wanted. */
        beginBackground: (): BackgroundTicket | null => {
            if (foreground > 0 || background) return null;
            let finish: () => void = () => undefined;
            const done = new Promise<void>((resolve) => { finish = resolve; });
            const job = { yielded: false, stop: null as (() => unknown) | null, done, finish };
            background = job;
            return {
                yielded: () => job.yielded,
                setStop: (stop) => {
                    job.stop = stop;
                    if (job.yielded) callStop(stop);
                },
                end: () => {
                    if (background !== job) return;
                    background = null;
                    job.finish();
                },
            };
        },
        yieldBackground,
        /** The model is in use or wanted (a background job included). */
        busy: (): boolean => foreground > 0 || background !== null,
    };
};
