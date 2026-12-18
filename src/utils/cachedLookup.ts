/**
 * A small value fetched from the server ahead of time and reused for a while:
 * one request at a time, failures are not remembered, and `invalidate` drops
 * the value (and the answer of a request already on its way).
 *
 * Pure, so it runs under node tests.
 */
export interface CachedLookup<T> {
    /** The fresh value, or a request for it (joined if one is on its way). */
    get(): Promise<T>;
    /** Starts fetching unless a fresh value is at hand. Never throws. */
    prefetch(): void;
    /** Forgets the value; the next `get` asks the server again. */
    invalidate(): void;
}

export const createCachedLookup = <T>(
    fetcher: () => Promise<T>,
    ttlMs: number,
    now: () => number = Date.now,
): CachedLookup<T> => {
    let cached: { value: T; at: number } | null = null;
    let inFlight: Promise<T> | null = null;
    let generation = 0;

    const get = (): Promise<T> => {
        if (cached && now() - cached.at < ttlMs) return Promise.resolve(cached.value);
        if (inFlight) return inFlight;
        const requestGeneration = generation;
        // Through a resolved promise: a fetcher that throws at once still
        // finishes after `inFlight` is set below.
        const request: Promise<T> = Promise.resolve()
            .then(fetcher)
            .then((value) => {
                if (requestGeneration === generation) cached = { value, at: now() };
                return value;
            })
            .finally(() => {
                if (inFlight === request) inFlight = null;
            });
        inFlight = request;
        return request;
    };

    return {
        get,
        prefetch: () => {
            get().catch(() => undefined);
        },
        invalidate: () => {
            generation += 1;
            cached = null;
            inFlight = null;
        },
    };
};
