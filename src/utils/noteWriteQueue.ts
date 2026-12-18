/**
 * Writes to one note, one at a time (hooks/useNotes).
 *
 * A note write is a read-modify-write: the editor's save, a version step, the
 * background transcription each start from what the note says and save the
 * whole note back. Run side by side, the slower one would save its older base
 * over the newer text. Every write to a note goes through its queue, in call
 * order; different notes never wait for each other.
 *
 * `updateFromLatest` is for writers that compose their change from the note
 * (the background puts words at the end of the text): the note is read anew
 * inside the queue, the change is built from that copy, and the note is read
 * once more just before the save; if anything changed in between (sync, another
 * screen), the change is built again from the newer copy. Pure, no imports:
 * tested under node.
 */

export type KeyedQueue = {
    enqueue: <T>(key: string, task: () => Promise<T>) => Promise<T>;
};

/**
 * NEVER enqueue a write for a key from inside a running write for the same
 * key: the inner one waits for the outer one, which waits for the inner one -
 * the note is stuck for good. A queued task calls the unqueued version
 * instead (in hooks/useNotes the `…Now` functions; the queued wrappers are
 * for callers outside the queue only).
 *
 * The queue catches what it can see: an enqueue for the key made while that
 * key's task is starting (its synchronous part, before its first await) is
 * refused with this error instead of hanging. After an await JavaScript cannot
 * tell the task's own calls from an independent caller's, so there the rule
 * above is the only guard.
 */
export class ReentrantNoteWriteError extends Error {
    constructor(key: string) {
        super(`A write for note ${key} was queued from inside a running write for the same note: it would wait for itself forever. Call the unqueued (…Now) version from inside the queue.`);
        this.name = 'ReentrantNoteWriteError';
    }
}

export const createKeyedQueue = (): KeyedQueue => {
    const tails = new Map<string, Promise<unknown>>();
    /** Keys whose task is in its synchronous start right now (nested starts of different keys stack). */
    const starting: string[] = [];
    return {
        enqueue: <T>(key: string, task: () => Promise<T>): Promise<T> => {
            if (starting.includes(key)) return Promise.reject(new ReentrantNoteWriteError(key));
            const start = (): Promise<T> => {
                starting.push(key);
                try {
                    return task();
                } finally {
                    starting.pop();
                }
            };
            const previous = tails.get(key) ?? Promise.resolve();
            // A previous write's failure must not stop this one; its own
            // rejection still reaches its caller.
            const run = previous.then(start, start);
            const tail = run.then(() => undefined, () => undefined);
            tails.set(key, tail);
            void tail.then(() => {
                if (tails.get(key) === tail) tails.delete(key);
            });
            return run;
        },
    };
};

/** How many times a change is built again when the note keeps changing under it. */
export const UPDATE_FROM_LATEST_ATTEMPTS = 3;

/**
 * Builds a change from the latest copy of a note and saves it, unless the note
 * changed in between. Returns null when there is no note, the builder declined
 * (`null`), or the note kept changing: nothing was written then.
 * Call it inside the note's queue.
 */
export const updateFromLatest = async <N, U, R>(io: {
    read: () => Promise<N | null>;
    build: (latest: N) => U | null | Promise<U | null>;
    /** Saves `updates` over `latest` (the copy they were built from). */
    write: (latest: N, updates: U) => Promise<R>;
    /** The two copies say the same (nothing changed between the reads). */
    same: (a: N, b: N) => boolean;
    attempts?: number;
}): Promise<R | null> => {
    const attempts = io.attempts ?? UPDATE_FROM_LATEST_ATTEMPTS;
    for (let attempt = 0; attempt < attempts; attempt++) {
        const latest = await io.read();
        if (!latest) return null;
        const updates = await io.build(latest);
        if (updates === null || updates === undefined) return null;
        // The builder may wait (settings, the account): check nothing moved meanwhile.
        const check = await io.read();
        if (!check) return null;
        if (!io.same(latest, check)) continue;
        return io.write(latest, updates);
    }
    return null;
};
