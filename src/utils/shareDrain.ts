/**
 * "Share -> Vaulto" intake without losing a share (services/shareIntake). Pure:
 * tested under node.
 *
 * Android keeps shares in a queue (ShareIntentStore) and says "something
 * arrived" with an event. The event is only a hint: whatever asks while a
 * drain runs (the event, the app coming to the front, the screen mounting)
 * makes it go round once more, so a share that lands while the previous one is
 * being imported is never left behind until the next share.
 */

/** At most this many shares in one round (a native side that never empties cannot hang the app). */
export const SHARE_DRAIN_MAX_PER_ROUND = 20;

/**
 * Runs `takeOne` until it reports nothing more was taken. A request while it
 * runs asks for one more round afterwards instead of being dropped. `takeOne`
 * throwing ends the round (the next request starts over).
 */
export const createShareDrain = (takeOne: () => Promise<boolean>) => {
    let running: Promise<void> | null = null;
    let again = false;
    const request = (): Promise<void> => {
        if (running) {
            again = true;
            return running;
        }
        running = (async () => {
            try {
                do {
                    again = false;
                    for (let count = 0; count < SHARE_DRAIN_MAX_PER_ROUND; count += 1) {
                        let taken = false;
                        try {
                            taken = await takeOne();
                        } catch {
                            taken = false;
                        }
                        if (!taken) break;
                    }
                } while (again);
            } finally {
                running = null;
            }
        })();
        return running;
    };
    return { request, isRunning: () => running !== null };
};

/** Shared files from an earlier run older than this are deleted, not imported. */
export const ORPHANED_SHARE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type OrphanedShare = { path: string; modifiedMs: number };

/**
 * Files the native side copied for a share in an earlier run that never reached
 * a note (the app was killed, or an older version lost the event): recent ones
 * are imported (oldest first), old ones removed. A file the intake journal
 * already names is left to its start-up recovery (services/recordingIntake).
 */
export const planOrphanedShares = (
    files: readonly OrphanedShare[],
    journaled: ReadonlySet<string>,
    now: number,
    maxAgeMs = ORPHANED_SHARE_MAX_AGE_MS,
): { importPaths: string[]; removePaths: string[] } => {
    const importable: OrphanedShare[] = [];
    const removePaths: string[] = [];
    for (const file of files) {
        if (!file.path || journaled.has(file.path)) continue;
        if (!(file.modifiedMs > 0) || now - file.modifiedMs > maxAgeMs) removePaths.push(file.path);
        else importable.push(file);
    }
    importable.sort((a, b) => a.modifiedMs - b.modifiedMs);
    return { importPaths: importable.map((file) => file.path), removePaths };
};

const MIME_BY_EXTENSION: Record<string, string> = {
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    webm: 'audio/webm',
    aac: 'audio/aac',
    amr: 'audio/amr',
    '3gp': 'audio/3gpp',
};

/** The type of a shared copy, from the extension the native side gave it. */
export const sharedAudioMimeType = (path: string): string => {
    const name = path.split('/').pop() || '';
    const dot = name.lastIndexOf('.');
    const extension = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
    return MIME_BY_EXTENSION[extension] || 'audio/mp4';
};
