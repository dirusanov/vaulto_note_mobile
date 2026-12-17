import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RecordingFailure } from '../utils/recordingStatus';

export type PendingTranscription = {
    noteId: string; recordingId: string; variantId: string; micMode?: 'agent' | 'force_text'; segments?: string[]; segmentsEncrypted?: boolean;
    /** Why the last attempt gave no text; only shown to the user (utils/recordingStatus). */
    failure?: RecordingFailure;
};
const PREFIX = 'vaulto_pending_transcriptions_v1:';
const FAILURES: ReadonlySet<unknown> = new Set<RecordingFailure>(['offline', 'network', 'limit', 'model', 'error']);

// The notes list and the open note show what waits for text; they follow every
// change to the queue here instead of reading AsyncStorage on each render.
const listeners = new Set<(userId: string, items: PendingTranscription[]) => void>();
const publish = (userId: string, items: PendingTranscription[]) => {
    listeners.forEach((listener) => listener(userId, items));
};
const write = async (userId: string, items: PendingTranscription[]) => {
    if (items.length) await AsyncStorage.setItem(PREFIX + userId, JSON.stringify(items));
    else await AsyncStorage.removeItem(PREFIX + userId);
    publish(userId, items);
};
// A reconnect and a new recording can update the same queue concurrently.
let writes: Promise<unknown> = Promise.resolve();
const serialized = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = writes.then(operation, operation);
    writes = result.catch(() => undefined);
    return result;
};
const read = async (userId: string): Promise<PendingTranscription[]> => {
    const raw = await AsyncStorage.getItem(PREFIX + userId);
    if (!raw) return [];
    const items: unknown = JSON.parse(raw);
    if (!Array.isArray(items)) throw new Error('Invalid pending transcription queue');
    return items.filter((item): item is PendingTranscription => !!item
        && typeof item.noteId === 'string' && typeof item.recordingId === 'string'
        && typeof item.variantId === 'string')
        .map((item) => (item.failure === undefined || FAILURES.has(item.failure) ? item : { ...item, failure: undefined }));
};

// Only identifiers are stored here; audio and transcript stay in encrypted storage.
export const enqueuePendingTranscription = (userId: string, job: PendingTranscription): Promise<void> => serialized(async () => {
    const items = await read(userId);
    const next = items.filter((item) => item.recordingId !== job.recordingId || item.noteId !== job.noteId);
    await write(userId, [...next, job]);
});

/** Remembers why a recording is still without text (no-op once it left the queue). */
export const markPendingTranscriptionFailed = (userId: string, noteId: string, recordingId: string, failure: RecordingFailure): Promise<void> => serialized(async () => {
    const items = await read(userId);
    if (!items.some((item) => item.noteId === noteId && item.recordingId === recordingId && item.failure !== failure)) return;
    await write(userId, items.map((item) => (item.noteId === noteId && item.recordingId === recordingId ? { ...item, failure } : item)));
});

export const getPendingTranscriptions = (userId: string, noteId?: string): Promise<PendingTranscription[]> =>
    serialized(async () => (await read(userId)).filter((item) => noteId === undefined || item.noteId === noteId));

export const removePendingTranscription = (userId: string, noteId: string, recordingId: string): Promise<void> => serialized(async () => {
    const all = await read(userId);
    const items = all.filter((item) => item.noteId !== noteId || item.recordingId !== recordingId);
    if (items.length === all.length) return;
    await write(userId, items);
});

export const clearPendingTranscriptions = (userId?: string): Promise<string[]> => serialized(async () => {
    const keys = userId ? [PREFIX + userId] : (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(PREFIX));
    const paths: string[] = [];
    for (const key of keys) {
        for (const job of await read(key.slice(PREFIX.length))) {
            if (job.segmentsEncrypted) paths.push(...(job.segments ?? []));
        }
        await AsyncStorage.removeItem(key);
        publish(key.slice(PREFIX.length), []);
    }
    return paths;
});

/** Called only alongside the explicit guest-note migration on sign-in. */
export const movePendingTranscriptions = (fromUserId: string, toUserId: string): Promise<void> => serialized(async () => {
    if (fromUserId === toUserId) return;
    const source = await read(fromUserId);
    if (!source.length) return;
    const target = await read(toUserId);
    const ids = new Set(target.map((item) => JSON.stringify([item.noteId, item.recordingId])));
    await write(toUserId, [...target, ...source.filter((item) => !ids.has(JSON.stringify([item.noteId, item.recordingId])))]);
    await write(fromUserId, []);
});

/** Follows every change to a user's queue (hooks/useRecordingStatus). */
export const subscribePendingTranscriptions = (listener: (userId: string, items: PendingTranscription[]) => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

// Recordings being transcribed right now. In memory on purpose: after the app
// is closed nothing runs, so nothing can be left looking "in progress"; the
// queue entry stays and the note retries it when opened.
const activeIds = new Map<string, number>();
const activeListeners = new Set<() => void>();
let activeSnapshot: ReadonlySet<string> = new Set();
const publishActive = () => {
    activeSnapshot = new Set(activeIds.keys());
    activeListeners.forEach((listener) => listener());
};

/** Marks a recording as being transcribed; call the returned function when done. */
export const beginTranscription = (recordingId: string): (() => void) => {
    activeIds.set(recordingId, (activeIds.get(recordingId) ?? 0) + 1);
    publishActive();
    let ended = false;
    return () => {
        if (ended) return;
        ended = true;
        const left = (activeIds.get(recordingId) ?? 1) - 1;
        if (left > 0) activeIds.set(recordingId, left);
        else activeIds.delete(recordingId);
        publishActive();
    };
};

export const getActiveTranscriptions = (): ReadonlySet<string> => activeSnapshot;

export const subscribeActiveTranscriptions = (listener: () => void): (() => void) => {
    activeListeners.add(listener);
    return () => { activeListeners.delete(listener); };
};
