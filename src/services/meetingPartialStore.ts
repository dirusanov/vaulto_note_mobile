import AsyncStorage from '@react-native-async-storage/async-storage';
import { decrypt, encryptForDevice } from '../crypto/encryption';
import type { MeetingPartDone } from './meetingTranscription';
import type { MeetingGap } from '../utils/meetingPartial';

/**
 * A meeting still waiting for some of its parts: the text of the parts already
 * transcribed (they are not sent, or billed, again) and the marker lines put in
 * the note for the missing ones. Encrypted with the device key, like a
 * recording's transcript; removed once the meeting is complete or deleted.
 * The retry queue itself (pendingTranscriptions) keeps holding the job.
 */
export interface MeetingPartialState {
    parts: (MeetingPartDone | null)[];
    /** Markers in the note; empty until text was put there. */
    gaps: MeetingGap[];
    /** The version the text went into. */
    variantId?: string;
}

const PREFIX = 'vaulto_meeting_partial_v1:';

// Parts finish concurrently: one read-modify-write at a time.
let writes: Promise<unknown> = Promise.resolve();
const serialized = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = writes.then(operation, operation);
    writes = result.catch(() => undefined);
    return result;
};

const read = async (recordingId: string): Promise<MeetingPartialState | null> => {
    const raw = await AsyncStorage.getItem(PREFIX + recordingId);
    if (!raw) return null;
    try {
        const state = JSON.parse(await decrypt(raw)) as MeetingPartialState;
        return state && Array.isArray(state.parts) && Array.isArray(state.gaps) ? state : null;
    } catch (error) {
        // Another device key (reinstall): the parts are simply transcribed again.
        console.warn('[Meeting] Saved parts unreadable', error);
        return null;
    }
};

const write = async (recordingId: string, state: MeetingPartialState) =>
    AsyncStorage.setItem(PREFIX + recordingId, await encryptForDevice(JSON.stringify(state)));

export const getMeetingPartial = (recordingId: string): Promise<MeetingPartialState | null> =>
    serialized(() => read(recordingId));

export const saveMeetingPartial = (recordingId: string, state: MeetingPartialState): Promise<void> =>
    serialized(() => write(recordingId, state));

/** Keeps one part's text as soon as it came back. */
export const saveMeetingPart = (recordingId: string, total: number, index: number, part: MeetingPartDone): Promise<void> =>
    serialized(async () => {
        const state = (await read(recordingId)) ?? { parts: [], gaps: [] };
        const parts = Array.from({ length: Math.max(total, state.parts.length) }, (_, at) => state.parts[at] ?? null);
        parts[index] = part;
        await write(recordingId, { ...state, parts });
    });

export const removeMeetingPartial = (recordingId: string): Promise<void> =>
    serialized(() => AsyncStorage.removeItem(PREFIX + recordingId));

/** On wiping local data: these recordings (or, without ids, every one). */
export const clearMeetingPartials = (recordingIds?: string[]): Promise<void> => serialized(async () => {
    const keys = recordingIds
        ? recordingIds.map((id) => PREFIX + id)
        : (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(PREFIX));
    if (keys.length) await AsyncStorage.multiRemove(keys);
});
