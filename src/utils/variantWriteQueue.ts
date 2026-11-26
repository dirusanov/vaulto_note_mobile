/**
 * A write queue per note variant (the original or one of its versions).
 *
 * A variant write is a read-modify-write: it resolves the variant's text,
 * compares it with the new text, then persists. Writers running in parallel
 * (an agent step, a dictation preview, a tag line) would each resolve the same
 * base, and the slower one would persist its older text over the newer result.
 * Enqueueing every write runs them one at a time, in call order; different
 * variants never wait for each other.
 */
export type VariantWriteTask<T> = () => Promise<T>;

export interface VariantWriteQueue {
    enqueue: <T>(variantId: string, task: VariantWriteTask<T>) => Promise<T>;
    /** Drops every tail (a note switch: queued writes belong to the old note). */
    reset: () => void;
}

export const createVariantWriteQueue = (): VariantWriteQueue => {
    const tails: Record<string, Promise<unknown>> = {};

    return {
        enqueue: <T>(variantId: string, task: VariantWriteTask<T>): Promise<T> => {
            // A previous write's failure must not stop this one; the task's
            // own rejection still reaches its caller.
            const previous = tails[variantId] ?? Promise.resolve();
            const run = previous.then(task, task);
            tails[variantId] = run.then(() => undefined, () => undefined);
            return run;
        },
        reset: () => {
            for (const key of Object.keys(tails)) delete tails[key];
        },
    };
};
