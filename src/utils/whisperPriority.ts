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

type Job = {
    yielded: boolean;
    stop: (() => unknown) | null;
    done: Promise<void>;
    finish: () => void;
};

const newJob = (): Job => {
    let finish: () => void = () => undefined;
    const done = new Promise<void>((resolve) => { finish = resolve; });
    return { yielded: false, stop: null, done, finish };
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

    const askToYield = (job: Job): Promise<void> => {
        if (!job.yielded) {
            job.yielded = true;
            callStop(job.stop);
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
            if (job.yielded) callStop(stop);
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
