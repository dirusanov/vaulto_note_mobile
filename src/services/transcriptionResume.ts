import { useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform } from 'react-native';
import { currentLocalOwner } from '../utils/localOwner';
import { storage } from '../utils/storage';
import { noteToResume, parseResumeMarker } from '../utils/transcriptionKeepAlive';
import { getPendingTranscriptions, isNoteOpen } from './pendingTranscriptions';
import { isTranscriptionKeepAliveHeld, onTranscriptionKeepAliveRefused } from './transcriptionForeground';

/**
 * A transcription whose foreground service Android refused (the app was already
 * in the background, Android 12+) runs unprotected and may die with the
 * process. Its note is marked; back in the app, the background retry
 * (services/pendingTranscriptionRetry.ts) is woken for it, with that note's
 * pauses after failures cleared, and transcribes the recording still in the
 * pending queue without opening the note (an open note retries its own).
 * Nothing is lost either way: the recording is saved and queued before the
 * transcription starts.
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
        // The owner as of now: a first-launch provisional id may already have moved to the guest.
        if (!finished) void mark(currentLocalOwner(userId), noteId).catch(() => undefined);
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

/**
 * On launch and on every return to the app: a transcription that died is
 * handed to `resume` (the background retry), never by opening its note.
 */
export const useTranscriptionResume = (
    getAllNotes: () => NoteLike[],
    isHydrated: boolean,
    resume: (noteId: string) => void,
) => {
    const getAllNotesRef = useRef(getAllNotes);
    getAllNotesRef.current = getAllNotes;
    const resumeRef = useRef(resume);
    resumeRef.current = resume;
    useEffect(() => {
        if (Platform.OS !== 'android' || !isHydrated) return;
        let busy = false;
        const check = async () => {
            if (busy) return;
            busy = true;
            try {
                const workInFlight = flowsInFlight > 0 || isTranscriptionKeepAliveHeld();
                if (workInFlight) return;
                const stored = parseResumeMarker(await AsyncStorage.getItem(KEY));
                if (!stored) return;
                // Marked under a provisional first-launch id that has since moved to the guest.
                const marker = { ...stored, userId: currentLocalOwner(stored.userId) };
                const userId = await storage.getUserId();
                const hasPendingJob = userId === marker.userId
                    && (await getPendingTranscriptions(marker.userId, marker.noteId)).length > 0;
                const noteId = noteToResume(marker, {
                    now: Date.now(),
                    userId,
                    workInFlight: flowsInFlight > 0 || isTranscriptionKeepAliveHeld(),
                    hasPendingJob,
                    note: getAllNotesRef.current().find((item) => item.id === marker.noteId),
                    // An open note screen retries its own recordings.
                    openNoteId: isNoteOpen(marker.noteId) ? marker.noteId : null,
                });
                await clear();
                if (noteId) resumeRef.current(noteId);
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
