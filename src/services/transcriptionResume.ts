import { useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import { navigationRef } from '../navigation/deepLinks';
import { storage } from '../utils/storage';
import { noteToResume, parseResumeMarker } from '../utils/transcriptionKeepAlive';
import { getPendingTranscriptions } from './pendingTranscriptions';
import { isTranscriptionKeepAliveHeld, onTranscriptionKeepAliveRefused } from './transcriptionForeground';

/**
 * A transcription whose foreground service Android refused (the app was already
 * in the background, Android 12+) runs unprotected and may die with the
 * process. Its note is marked; back in the app, the note opens again and its
 * screen retries the recording still in the pending queue
 * (services/pendingTranscriptions.ts). Nothing is lost either way: the
 * recording is saved and queued before the transcription starts.
 */

const KEY = 'vaulto_transcription_resume_v1';
let writes: Promise<unknown> = Promise.resolve();
const serialized = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = writes.then(operation, operation);
    writes = result.catch(() => undefined);
    return result;
};

/** Note screens with a recording flow running in this process. */
let flowsInFlight = 0;

const mark = (userId: string, noteId: string) => serialized(() =>
    AsyncStorage.setItem(KEY, JSON.stringify({ userId, noteId, at: Date.now() })));

const clear = (noteId?: string) => serialized(async () => {
    const marker = parseResumeMarker(await AsyncStorage.getItem(KEY));
    if (marker && noteId !== undefined && marker.noteId !== noteId) return;
    await AsyncStorage.removeItem(KEY);
});

/**
 * From the moment a recording is saved and queued until its transcription step
 * ends in this process: a refused service start marks the note. The returned
 * `done` unmarks it (the work finished here, whatever the outcome).
 */
export const watchTranscriptionForResume = (userId: string, noteId: string): (() => void) => {
    if (Platform.OS !== 'android') return () => undefined;
    let finished = false;
    flowsInFlight += 1;
    const unsubscribe = onTranscriptionKeepAliveRefused(() => {
        if (!finished) void mark(userId, noteId).catch(() => undefined);
    });
    return () => {
        if (finished) return;
        finished = true;
        flowsInFlight = Math.max(0, flowsInFlight - 1);
        unsubscribe();
        void clear(noteId).catch(() => undefined);
    };
};

type NoteLike = { id: string; deleted?: boolean; pending_delete?: boolean; locked?: boolean; privacy?: string };

/** On launch and on every return to the app: reopens a note whose transcription died. */
export const useTranscriptionResume = (getAllNotes: () => NoteLike[], isHydrated: boolean) => {
    const getAllNotesRef = useRef(getAllNotes);
    getAllNotesRef.current = getAllNotes;
    useEffect(() => {
        if (Platform.OS !== 'android' || !isHydrated) return;
        let busy = false;
        const check = async () => {
            if (busy) return;
            busy = true;
            try {
                const workInFlight = flowsInFlight > 0 || isTranscriptionKeepAliveHeld();
                if (workInFlight) return;
                const marker = parseResumeMarker(await AsyncStorage.getItem(KEY));
                if (!marker) return;
                for (let attempt = 0; attempt < 30 && !navigationRef.isReady(); attempt += 1) {
                    await new Promise((resolve) => setTimeout(resolve, 100));
                }
                const userId = await storage.getUserId();
                const hasPendingJob = userId === marker.userId
                    && (await getPendingTranscriptions(marker.userId, marker.noteId)).length > 0;
                const current = navigationRef.isReady() ? navigationRef.getCurrentRoute() : undefined;
                const openNoteId = current?.name === 'NoteEdit'
                    ? ((current.params as { noteId?: string } | undefined)?.noteId ?? null)
                    : null;
                const noteId = noteToResume(marker, {
                    now: Date.now(),
                    userId,
                    workInFlight: flowsInFlight > 0 || isTranscriptionKeepAliveHeld(),
                    hasPendingJob,
                    note: getAllNotesRef.current().find((item) => item.id === marker.noteId),
                    openNoteId,
                });
                await clear();
                if (noteId && navigationRef.isReady()) {
                    (navigationRef.navigate as any)('NoteEdit', { noteId });
                }
            } catch (error) {
                console.warn('[TranscriptionResume] Could not reopen the interrupted note', error);
            } finally {
                busy = false;
            }
        };
        void check();
        const subscription = AppState.addEventListener('change', (state) => {
            if (state === 'active') void check();
        });
        return () => subscription.remove();
    }, [isHydrated]);
};
