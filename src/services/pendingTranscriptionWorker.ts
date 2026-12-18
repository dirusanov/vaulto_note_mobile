import { useEffect, useRef } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import type { Note } from '../api/notes';
import { getVoiceRecordingsLocal, saveVoiceRecordingLocal } from './DatabaseService';
import { AudioService } from './AudioService';
import { transcribeMeetingParts } from './meetingTranscription';
import { enqueuePendingTranscription, getPendingTranscriptions, removePendingTranscription, type PendingTranscription } from './pendingTranscriptions';
import { isOnDeviceTranscriptionActive, transcribeAudio, type TranscriptionResult } from './TranscriptionService';
import { holdTranscriptionKeepAlive, shouldKeepAliveForRecording } from './transcriptionForeground';
import { isDeviceAgentCandidate, resolveVoiceAgentRoute } from './voiceAgent';
import { isDeviceOffline } from '../utils/connectivity';
import { cleanDictation } from '../utils/dictationCleanup';
import { buildDictationInsert } from '../utils/dictationInsert';
import { timingsFromTranscription } from '../utils/phraseTiming';
import {
    backgroundTextAction,
    createBackoff,
    createNoteClaims,
    isNoteOpenToWorker,
    jobKey,
    nextWakeDelay,
    pickNextJob,
} from '../utils/pendingTranscriptionQueue';
import { stripAudioEmbedsFromRichContent } from '../utils/richContent';
import { getDictationCleanupEnabledCached, getOnDeviceTranscription, getPrivateAIAllowed, storage } from '../utils/storage';

/**
 * Recordings saved without text (no network, limits, a transcription killed
 * with the app) wait in the pending queue (services/pendingTranscriptions.ts).
 * An open note screen transcribes its own; this worker does the rest, one at a
 * time, with no screen: on launch once the notes are loaded, on every return
 * to the app, when the network comes back and when a screen leaves a note with
 * work left. Long ones hold the foreground service (Android).
 *
 * - A note is worked on by its screen or by the worker, never both
 *   (`noteClaims`); a screen opened mid-way wins and the result is dropped.
 * - Only the current account's readable notes: not locked, hidden or deleted.
 * - The text goes in through the notes store, composed from the note's latest
 *   text right before the write (no screen has the note, so nothing else is
 *   writing it).
 * - A failure leaves the job queued and waits (1 min, 5, 15, 60, 6 h) before
 *   it is tried again; nothing is retried in a loop, no error is shown.
 * - What may be a voice command is not run here: the transcript is kept on the
 *   recording and the note screen runs it the next time the note is opened.
 */

export const noteClaims = createNoteClaims();
const backoff = createBackoff();

export type WorkerNotes = {
    getAllNotes: () => Note[];
    updateNote: (id: string, updates: Partial<Note>) => Promise<Note>;
    updateImprovement: (noteId: string, improvementId: string, updates: { content?: string }) => Promise<unknown>;
};

type JobOutcome = 'done' | 'failed' | 'skipped';

let notesApi: WorkerNotes | null = null;
/** The account whose notes the store holds now. */
let ownerId: string | null = null;
let signedIn = false;
let running = false;
let again = false;
let wakeTimer: ReturnType<typeof setTimeout> | null = null;

const findNote = (noteId: string): Note | undefined => notesApi?.getAllNotes().find((note) => note.id === noteId);

const deleteSegments = async (job: PendingTranscription) => {
    for (const path of job.segments ?? []) await AudioService.deleteAudioFile(path).catch(() => undefined);
};

const transcribe = async (
    job: PendingTranscription,
    filePath: string,
    onDeviceOnly: boolean,
): Promise<TranscriptionResult & { parts?: unknown[] }> => {
    if (job.segments?.length) {
        const onDevice = onDeviceOnly || await getOnDeviceTranscription() || await isOnDeviceTranscriptionActive();
        return transcribeMeetingParts(job.segments, job.recordingId, !!job.segmentsEncrypted, {
            concurrency: onDevice ? 1 : 3,
            exists: async (uri) => (await FileSystem.getInfoAsync(uri)).exists,
            decrypt: (uri, prefix) => AudioService.readAudioFile(uri, prefix),
            remove: (uri) => FileSystem.deleteAsync(uri, { idempotent: true }),
            transcribe: (uri, key) => transcribeAudio(uri, undefined, { onDeviceOnly, allowConsentPrompt: false, idempotencyKey: key }),
            onPart: () => undefined,
        });
    }
    let sourceUri: string | undefined;
    try {
        sourceUri = await AudioService.readAudioFile(filePath, `transcription_${job.recordingId}`);
        return await transcribeAudio(sourceUri, undefined, { onDeviceOnly, allowConsentPrompt: false, idempotencyKey: job.recordingId });
    } finally {
        if (sourceUri) await FileSystem.deleteAsync(sourceUri, { idempotent: true }).catch(() => undefined);
    }
};

/** Adds the text to the job's version of the note (the original if that version is gone). */
const insertIntoNote = async (job: PendingTranscription, noteText: string, rawText: string) => {
    const note = findNote(job.noteId);
    if (!notesApi || !note || !isNoteOpenToWorker(note)) throw new Error('Note unavailable');
    const improvement = job.variantId !== 'original'
        ? note.improvements?.find((item) => item.id === job.variantId && !item.deleted)
        : undefined;
    if (improvement) {
        const base = stripAudioEmbedsFromRichContent(improvement.content || '');
        await notesApi.updateImprovement(job.noteId, improvement.id, {
            content: buildDictationInsert(improvement.id, base, noteText, improvement.option_id),
        });
        await notesApi.updateNote(job.noteId, { encrypted_transcription: rawText });
        return;
    }
    const base = stripAudioEmbedsFromRichContent(note.content || '');
    await notesApi.updateNote(job.noteId, {
        content: buildDictationInsert('original', base, noteText),
        encrypted_transcription: rawText,
    });
};

const processJob = async (userId: string, job: PendingTranscription): Promise<JobOutcome> => {
    const recording = (await getVoiceRecordingsLocal(userId, job.noteId)).find((item) => item.id === job.recordingId);
    if (!recording) return 'failed';
    // Transcribed before (a crash after the text went in): never twice.
    if (recording.transcription?.trim()) {
        await removePendingTranscription(userId, job.noteId, job.recordingId);
        if (job.segmentsEncrypted) await deleteSegments(job);
        return 'done';
    }
    const note = findNote(job.noteId);
    if (!note || !isNoteOpenToWorker(note)) return 'skipped';
    // Protected notes never leave the phone; a private (device-only) note goes
    // to the cloud only if the user allowed that for all private notes (the
    // screen would ask; nobody is there to ask now).
    const onDeviceOnly = !!note.is_protected
        || (note.storage_scope === 'local_only' && !(await getPrivateAIAllowed()));

    const hold = shouldKeepAliveForRecording(recording.duration) || job.segments?.length
        ? holdTranscriptionKeepAlive()
        : null;
    let result: Awaited<ReturnType<typeof transcribe>>;
    try {
        result = await transcribe(job, recording.file_path, onDeviceOnly);
    } finally {
        hold?.release();
    }

    // Opened on screen, switched account, deleted or locked meanwhile: the
    // screen (or nobody) takes over; the job stays queued, with no wait.
    if (noteClaims.isOnScreen(job.noteId)) return 'skipped';
    if (ownerId !== userId || await storage.getUserId() !== userId) return 'skipped';
    if (!isNoteOpenToWorker(findNote(job.noteId))) return 'skipped';
    if (!(await getVoiceRecordingsLocal(userId, job.noteId)).some((item) => item.id === job.recordingId)) return 'skipped';
    if (!result.success) {
        console.warn('[PendingTranscriptions] Still no text; kept for later', result.errorKind ?? result.error);
        return 'failed';
    }

    const text = result.text.trim();
    const timings = timingsFromTranscription(text, result as Parameters<typeof timingsFromTranscription>[1]);
    if (!text) {
        await removePendingTranscription(userId, job.noteId, job.recordingId);
        await deleteSegments(job);
        return 'done';
    }

    const looksLikeCommand = isDeviceAgentCandidate(text);
    const agentRoute = backgroundTextAction(job, { agentAvailable: true, looksLikeCommand }) === 'defer'
        ? await resolveVoiceAgentRoute({ signedIn, protectedNote: !!note.is_protected }).catch(() => null)
        : null;
    const action = backgroundTextAction(job, { agentAvailable: agentRoute !== null, looksLikeCommand });
    if (action === 'defer') {
        await saveVoiceRecordingLocal(userId, { ...recording, transcription: text, timings });
        await enqueuePendingTranscription(userId, { ...job, awaitingAgent: true });
        return 'done';
    }

    const noteText = job.segments?.length || !getDictationCleanupEnabledCached() ? text : cleanDictation(text);
    await insertIntoNote(job, noteText, text);
    await saveVoiceRecordingLocal(userId, { ...recording, transcription: text, timings });
    await removePendingTranscription(userId, job.noteId, job.recordingId);
    await deleteSegments(job);
    return 'done';
};

const scheduleWake = (delay: number | null) => {
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeTimer = null;
    if (delay === null) return;
    wakeTimer = setTimeout(() => {
        wakeTimer = null;
        if (AppState.currentState === 'active') kickPendingTranscriptions();
    }, Math.max(1000, delay));
};

const drain = async () => {
    while (notesApi) {
        // A new job starts only in front: from the background Android refuses
        // the service that keeps a long one alive. The current one finishes.
        if (AppState.currentState !== 'active') return;
        const userId = ownerId;
        if (!userId || await storage.getUserId() !== userId) return;
        if ((await isDeviceOffline()) && !(await isOnDeviceTranscriptionActive())) return;
        const jobs = await getPendingTranscriptions(userId);
        const now = Date.now();
        const job = pickNextJob(jobs, { now, getNote: findNote, isNoteBusy: noteClaims.isBusy, backoff });
        if (!job) {
            scheduleWake(nextWakeDelay(jobs, { now, getNote: findNote, backoff }));
            return;
        }
        const release = noteClaims.tryClaimForWorker(job.noteId);
        if (!release) return;
        let outcome: JobOutcome = 'failed';
        try {
            outcome = await processJob(userId, job);
        } catch (error) {
            console.warn('[PendingTranscriptions] Kept for a later try', error);
            outcome = 'failed';
        } finally {
            release();
        }
        if (outcome === 'done') backoff.succeed(jobKey(job));
        else if (outcome === 'failed') backoff.fail(jobKey(job), Date.now());
        // 'skipped': a screen, another account or nobody has it now; the next
        // pick leaves it out, so this cannot spin.
    }
};

/** Looks at the queue now (or right after the job in progress). */
export function kickPendingTranscriptions(): void {
    if (running) {
        again = true;
        return;
    }
    running = true;
    void (async () => {
        try {
            do {
                again = false;
                await drain();
            } while (again);
        } catch (error) {
            console.warn('[PendingTranscriptions] Queue check failed', error);
        } finally {
            running = false;
        }
    })();
}

/** A transcription of this note was interrupted (the app was killed), not failed: no wait. */
export const retryNoteTranscriptionsNow = (noteId: string): void => {
    backoff.expire((key) => (JSON.parse(key) as string[])[0] === noteId);
};

/** Mounted once, under the notes store (RootNavigator). */
export const usePendingTranscriptionWorker = (
    api: WorkerNotes & { isHydrated: boolean },
    auth: { userId: string | null; signedIn: boolean },
) => {
    const apiRef = useRef(api);
    apiRef.current = api;
    signedIn = auth.signedIn;
    useEffect(() => {
        if (!api.isHydrated || !auth.userId) {
            notesApi = null;
            ownerId = null;
            return;
        }
        ownerId = auth.userId;
        notesApi = {
            getAllNotes: () => apiRef.current.getAllNotes(),
            updateNote: (id, updates) => apiRef.current.updateNote(id, updates),
            updateImprovement: (noteId, improvementId, updates) => apiRef.current.updateImprovement(noteId, improvementId, updates),
        };
        kickPendingTranscriptions();
        const appState = AppState.addEventListener('change', (state) => {
            if (state === 'active') kickPendingTranscriptions();
        });
        let wasOnline: boolean | null = null;
        const network = NetInfo.addEventListener((state) => {
            const online = state.isConnected === true && state.isInternetReachable !== false;
            if (online && wasOnline === false) kickPendingTranscriptions();
            if (state.isInternetReachable !== null) wasOnline = online;
        });
        // A note screen closed with recordings still waiting: the worker takes them.
        const screens = noteClaims.onScreenReleased(() => kickPendingTranscriptions());
        return () => {
            appState.remove();
            network();
            screens();
            scheduleWake(null);
            notesApi = null;
            ownerId = null;
        };
    }, [api.isHydrated, auth.userId]);
};
