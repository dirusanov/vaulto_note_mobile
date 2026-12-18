/**
 * The phone's speech model runs one job at a time (services/LocalWhisperService
 * queues them). A job the app started on its own (the background retry of
 * queued recordings) must never keep the person waiting: it starts only when
 * the model is idle, and gives way as soon as anything else wants the model
 * (a recording made now, dictation, the local AI model, which does not fit in
 * memory next to it). Giving way stops Whisper (whisper.rn abort; on Android it
 * interrupts only with patches/whisper.rn+*.patch) and fails the job with
 * LOCAL_WHISPER_YIELDED; the recording stays queued and is tried later. A run
 * that finished before it noticed keeps its text (`awaitStoppableRun`).
 *
 * A job the person started and then walked away from (they left the note while
 * its recording was being transcribed: a "detached" job) counts as theirs while
 * nothing else wants the model, but gives way like a background one when the
 * person starts something new: a recording (`claimForUser`), dictation, the
 * local AI. The person is always first: the new thing starts at once instead
 * of competing with Whisper for the CPU.
 *
 * A run that is nearly done (`isNearlyDone`) is not stopped: Whisper drops a
 * cut-short run whole, so stopping at 97% would only make the queue transcribe
 * the whole recording again. It finishes and keeps its text; the recording has
 * already started on its own.
 * Pure: tested under node.
 */

export const LOCAL_WHISPER_YIELDED = 'local_whisper_yielded';

/**
 * Whisper decodes the audio in windows of up to 30 s, and whisper.rn reports
 * progress once per window, at its start (a 2:00 file: 0, 20, 40, 58, 78,
 * 100). So with at most one window of audio left by the reported progress,
 * the run is already in its last window: the remaining work is less than
 * that, while stopping throws away the whole run.
 */
export const WHISPER_WINDOW_SECONDS = 30;
/** Audio left (by progress) short enough to finish rather than give way: the last window. */
export const NEARLY_DONE_SECONDS = WHISPER_WINDOW_SECONDS;
/** Progress from which a run finishes rather than gives way... */
export const NEARLY_DONE_PERCENT = 90;
/** ...unless more audio than this is still left (a long file). */
export const NEARLY_DONE_MAX_SECONDS = 60;

/**
 * Whether a run at `percent` (whisper.rn progress, 0-100) of `audioSeconds`
 * (null: unknown) is close enough to the end to finish instead of giving way.
 * With the length known: in its last window (for a file of one window, from
 * the start), or at 90% of a file that is not long.
 */
export const isNearlyDone = (percent: number, audioSeconds: number | null): boolean => {
    if (!Number.isFinite(percent) || percent < 0) return false;
    const done = Math.min(100, percent);
    if (audioSeconds === null || !Number.isFinite(audioSeconds) || audioSeconds <= 0) {
        return done >= NEARLY_DONE_PERCENT;
    }
    const left = (audioSeconds * (100 - done)) / 100;
    return left <= NEARLY_DONE_SECONDS || (done >= NEARLY_DONE_PERCENT && left <= NEARLY_DONE_MAX_SECONDS);
};

/** Seconds of audio in a canonical 16 kHz mono PCM16 WAV of `bytes` (44-byte header). */
export const wavSecondsFromBytes = (bytes: number): number | null =>
    Number.isFinite(bytes) && bytes > 44 ? (bytes - 44) / 32000 : null;

export type BackgroundTicket = {
    /** Asked to give way: stop as soon as possible. */
    yielded: () => boolean;
    /** The running Whisper call's stop; called at once if already asked to give way. */
    setStop: (stop: (() => unknown) | null) => void;
    /** The running Whisper call's progress, 0-100 (a new run starts from 0). */
    setProgress: (percent: number) => void;
    /** Length of the audio being transcribed, null if unknown. */
    setAudioSeconds: (seconds: number | null) => void;
    /** Idempotent. */
    end: () => void;
};

type Job = {
    yielded: boolean;
    stop: (() => unknown) | null;
    progress: number;
    audioSeconds: number | null;
    done: Promise<void>;
    finish: () => void;
};

const nearlyDone = (job: Job) => job.stop !== null && isNearlyDone(job.progress, job.audioSeconds);

const newJob = (): Job => {
    let finish: () => void = () => undefined;
    const done = new Promise<void>((resolve) => { finish = resolve; });
    return { yielded: false, stop: null, progress: 0, audioSeconds: null, done, finish };
};

export const createWhisperPriority = () => {
    /** Jobs the person is waiting for, queued or running. */
    let foreground = 0;
    let background: Job | null = null;
    /** The person's jobs that may be left behind (`isDetached`), queued or running. */
    const userJobs = new Map<Job, () => boolean>();

    const callStop = (stop: (() => unknown) | null) => {
        if (!stop) return;
        try {
            void Promise.resolve(stop()).catch(() => undefined);
        } catch {
            // Already finished: nothing to stop.
        }
    };

    /** Resolves once the job is gone; a nearly done run is left to finish (and keeps its text). */
    const askToYield = (job: Job): Promise<void> => {
        if (!job.yielded) {
            job.yielded = true;
            if (!nearlyDone(job)) callStop(job.stop);
        }
        return job.done;
    };

    /** Asks a background job (if any) to give way; resolves once it is gone. */
    const yieldBackground = (): Promise<void> => {
        const job = background;
        if (!job) return Promise.resolve();
        return askToYield(job);
    };

    /** The background job and every job the person left behind give way; resolves once they are gone. */
    const yieldForUser = (): Promise<void> => {
        const waits: Promise<void>[] = [yieldBackground()];
        for (const [job, isDetached] of userJobs) {
            let detached = false;
            try {
                detached = isDetached();
            } catch {
                detached = false;
            }
            if (detached) waits.push(askToYield(job));
        }
        return Promise.all(waits).then(() => undefined);
    };

    const ticketFor = (job: Job, end: () => void): BackgroundTicket => ({
        yielded: () => job.yielded,
        setStop: (stop) => {
            job.stop = stop;
            job.progress = 0;
            if (job.yielded) callStop(stop);
        },
        setProgress: (percent) => {
            if (Number.isFinite(percent)) job.progress = percent;
        },
        setAudioSeconds: (seconds) => {
            job.audioSeconds = seconds;
        },
        end,
    });

    return {
        /** Someone or something the person is waiting for wants the model. */
        beginForeground: (): (() => void) => {
            foreground += 1;
            void yieldForUser();
            let ended = false;
            return () => {
                if (ended) return;
                ended = true;
                foreground = Math.max(0, foreground - 1);
            };
        },
        /** A job of the app's own: null when the model is in use or wanted. */
        beginBackground: (): BackgroundTicket | null => {
            if (foreground > 0 || background || userJobs.size > 0) return null;
            const job = newJob();
            background = job;
            return ticketFor(job, () => {
                if (background !== job) return;
                background = null;
                job.finish();
            });
        },
        /**
         * A job the person started (it waits for no one and blocks background
         * jobs), which gives way to the person's next action once `isDetached`
         * says they left it.
         */
        beginUserJob: (isDetached: () => boolean): BackgroundTicket => {
            const job = newJob();
            userJobs.set(job, isDetached);
            void yieldBackground();
            return ticketFor(job, () => {
                if (!userJobs.delete(job)) return;
                job.finish();
            });
        },
        /**
         * The person starts something that must not wait (a recording): the
         * background job and the jobs they left give way at once (not awaited),
         * and no background job starts until the returned `end()`.
         */
        claimForUser: (): (() => void) => {
            foreground += 1;
            void yieldForUser();
            let ended = false;
            return () => {
                if (ended) return;
                ended = true;
                foreground = Math.max(0, foreground - 1);
            };
        },
        yieldBackground,
        yieldForUser,
        /** The model is in use or wanted (a background job included). */
        busy: (): boolean => foreground > 0 || background !== null || userJobs.size > 0,
    };
};

/**
 * Waits for one stoppable Whisper run (whisper.rn `transcribe`: `{ stop, promise }`)
 * and hands its stop to the ticket, so giving way interrupts Whisper itself.
 * A run that came back whole is kept even if it was asked to give way meanwhile
 * (it finished before it noticed): throwing it away would only make the queue
 * transcribe the whole recording again. Only a run whisper.rn reports as cut
 * short (`isAborted`, or a rejection after the request) fails with
 * LOCAL_WHISPER_YIELDED.
 */
export const awaitStoppableRun = async <T extends { isAborted?: boolean }>(
    run: { promise?: Promise<T | null | undefined>; stop?: () => unknown },
    ticket?: BackgroundTicket,
): Promise<T> => {
    ticket?.setStop(run.stop ?? null);
    try {
        let payload: T;
        try {
            payload = ((await run.promise) ?? {}) as T;
        } catch (error) {
            // whisper.rn rejects an interrupted run (Android: "Code: -999").
            if (ticket?.yielded()) throw new Error(LOCAL_WHISPER_YIELDED);
            throw error;
        }
        if (payload.isAborted) throw new Error(LOCAL_WHISPER_YIELDED);
        return payload;
    } finally {
        ticket?.setStop(null);
    }
};
