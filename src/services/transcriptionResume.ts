import { useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import { storage } from '../utils/storage';
import { noteToResume, parseResumeMarker } from '../utils/transcriptionKeepAlive';
import { getPendingTranscriptions } from './pendingTranscriptions';
import { kickPendingTranscriptions, noteClaims, retryNoteTranscriptionsNow } from './pendingTranscriptionWorker';
import { isTranscriptionKeepAliveHeld, onTranscriptionKeepAliveRefused } from './transcriptionForeground';

/**
 * A transcription whose foreground service Android refused (the app was already
 * in the background, Android 12+) runs unprotected and may die with the
 * process. Its note is marked; back in the app, the background worker
 * (services/pendingTranscriptionWorker.ts) transcribes the recording still in
 * the pending queue at once, without waiting out a failure's backoff and
 * without opening the note. Nothing is lost either way: the recording is saved
 * and queued before the transcription starts.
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
 * ends in this process. The note belongs to this flow (the background worker
 * leaves it alone, even after the screen closes), and on Android a refused
 * service start marks it. The returned `done` releases and unmarks it (the
 * work finished here, whatever the outcome).
 */
export const watchTranscriptionForResume = (userId: string, noteId: string): (() => void) => {
    const releaseNote = noteClaims.claimForScreen(noteId);
    if (Platform.OS !== 'android') return releaseNote;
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
        releaseNote();
        void clear(noteId).catch(() => undefined);
    };
};

type NoteLike = { id: string; deleted?: boolean; pending_delete?: boolean; locked?: boolean; privacy?: string };

/** On launch and on every return to the app: a transcription that died is retried now. */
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
                const userId = await storage.getUserId();
                const hasPendingJob = userId === marker.userId
                    && (await getPendingTranscriptions(marker.userId, marker.noteId)).length > 0;
                const noteId = noteToResume(marker, {
                    now: Date.now(),
                    userId,
                    workInFlight: flowsInFlight > 0 || isTranscriptionKeepAliveHeld(),
                    hasPendingJob,
                    note: getAllNotesRef.current().find((item) => item.id === marker.noteId),
                    // An open screen retries its own recordings.
                    openNoteId: noteClaims.isOnScreen(marker.noteId) ? marker.noteId : null,
                });
                await clear();
                if (noteId) {
                    retryNoteTranscriptionsNow(noteId);
                    kickPendingTranscriptions();
                }
            } catch (error) {
                console.warn('[TranscriptionResume] Could not resume the interrupted transcription', error);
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
