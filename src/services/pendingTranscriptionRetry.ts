/**
 * Recordings saved without text (no network, a dropped upload, the app closed
 * mid-way) are transcribed again without opening their note: when the app
 * starts, when the network is back and when the app returns to the screen.
 *
 * One recording at a time, with a pause between them and a growing pause after
 * a failure (utils/pendingRetryPlan). Only the cloud, only with the cloud AI
 * permission already given (no dialog from here), never for protected or
 * hidden notes, private notes without "allow AI", "transcribe on this phone",
 * a local AI provider, meetings or recordings meant for another version: those
 * stay for the note. Used-up minutes and a missing model wait for the person.
 *
 * The words go into the note as the note's own plain-text retry puts them
 * (cleaned, at the end of the original, a title from them if it had none).
 * Words that sound like a request for the AI ("make a list of…") are not
 * pasted: the transcript waits in memory and the note runs them through its AI
 * when opened, without sending the audio again. A note open in an editor is
 * left to that editor; one opened while its recording was being transcribed
 * gets the transcript handed over the same way.
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import * as FileSystem from 'expo-file-system/legacy';
import { useAuth } from '../hooks/useAuth';
import { useEncryption } from '../context/EncryptionContext';
import { useNotesContext } from '../contexts/NotesContext';
import type { Note } from '../api/notes';
import { AudioService } from './AudioService';
import { getNoteById, getVoiceRecordingsLocal, saveVoiceRecordingLocal } from './DatabaseService';
import {
    beginTranscription,
    getPendingTranscriptions,
    handOffTranscript,
    lockedRecordings,
    markPendingTranscriptionFailed,
    isNoteOpen,
    openNoteIds,
    removePendingTranscription,
    tryLockRecording,
    type PendingTranscription,
} from './pendingTranscriptions';
import { ON_DEVICE_MODEL_REQUIRED, transcribeAudio } from './TranscriptionService';
import { resolveVoiceAgentRoute } from './voiceAgent';
import { currentLocalOwner } from '../utils/localOwner';
import { isDeviceOffline } from '../utils/connectivity';
import { isNetworkError } from '../utils/errorMessage';
import { getAIProvider, getDictationCleanupEnabled, getOnDeviceTranscription, getPrivateAIAllowed, storage } from '../utils/storage';
import { cleanDictation } from '../utils/dictationCleanup';
import { contentWithDictation } from '../utils/dictationInsert';
import { deriveTitleFromTranscript } from '../utils/richContent';
import { sanitizeDisplayLabel } from '../utils/markdownUtils';
import { timingsFromTranscription } from '../utils/phraseTiming';
import { looksLikeVoiceCommand } from '../utils/voiceCommand';
import {
    BACKGROUND_RETRY_GAP_MS,
    classifyAttempt,
    clearOfflineBackoff,
    createSingleFlight,
    nextBackoff,
    nextWakeDelay,
    selectBackgroundRetryJobs,
    type RetryBackoff,
} from '../utils/pendingRetryPlan';

type Context = {
    userId: string;
    signedIn: boolean;
    updateNote: (id: string, updates: Partial<Note>) => Promise<Note>;
    refreshProfile: () => Promise<unknown>;
};

let context: Context | null = null;
const backoff = new Map<string, RetryBackoff>();
/** Looked at and left for the note this session (protected, hidden, a request for the AI…). */
const skipped = new Set<string>();
let wakeTimer: ReturnType<typeof setTimeout> | null = null;

/** Read anew each time: the app can leave the screen during a pass. */
const inBackground = (): boolean => AppState.currentState === 'background';
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const LIMIT_OR_AUTH = /quota|limit|trial|credit|403|401|sign in|auth|session expired/i;

/** The settings allow a cloud upload made by the app on its own. */
const cloudAllowed = async (): Promise<boolean> => {
    if (await getOnDeviceTranscription()) return false;
    const provider = await getAIProvider();
    return provider !== 'local_whisper' && provider !== 'local_llm' && provider !== 'local';
};

type JobResult = 'done' | 'skip' | 'stop';

const retryOne = async (ctx: Context, owner: string, job: PendingTranscription): Promise<JobResult> => {
    const release = tryLockRecording(job.recordingId);
    if (!release) return 'skip';
    let endActive: (() => void) | null = null;
    let sourceUri: string | undefined;
    try {
        const note = await getNoteById(owner, job.noteId);
        if (!note || note.deleted || note.locked || note.is_protected || note.privacy === 'hidden'
            || (note.storage_scope === 'local_only' && !(await getPrivateAIAllowed()))) {
            skipped.add(job.recordingId);
            return 'skip';
        }
        const recording = (await getVoiceRecordingsLocal(owner, job.noteId)).find((item) => item.id === job.recordingId);
        if (!recording) {
            skipped.add(job.recordingId);
            return 'skip';
        }
        // Text already saved with the recording (a crash after it): the note's
        // retry drops such an entry too, without sending or inserting again.
        if (recording.transcription?.trim()) {
            await removePendingTranscription(owner, job.noteId, job.recordingId);
            return 'done';
        }
        if (isNoteOpen(job.noteId)) return 'skip';

        endActive = beginTranscription(job.recordingId);
        sourceUri = await AudioService.readAudioFile(recording.file_path, `transcription_${recording.id}`);
        const result = await transcribeAudio(sourceUri, undefined, {
            cloudOnly: true,
            allowConsentPrompt: false,
            idempotencyKey: recording.id,
        });
        if (result.error === ON_DEVICE_MODEL_REQUIRED) {
            skipped.add(job.recordingId);
            return 'stop';
        }
        const networkError = result.errorKind === 'network' || isNetworkError(result.error);
        const outcome = classifyAttempt({
            success: result.success,
            cloudConsentMissing: result.errorKind === 'cloudConsent',
            networkError,
            offline: !result.success && networkError && await isDeviceOffline(),
            limitOrAuth: LIMIT_OR_AUTH.test(result.error || ''),
        });
        if (outcome.kind === 'noConsent') return 'stop';
        if (outcome.kind !== 'done') {
            if (outcome.kind === 'later') backoff.set(job.recordingId, nextBackoff(backoff.get(job.recordingId), Date.now()));
            await markPendingTranscriptionFailed(owner, job.noteId, job.recordingId, outcome.failure).catch(() => undefined);
            return outcome.stopPass ? 'stop' : 'skip';
        }
        backoff.delete(job.recordingId);

        // Signed out (or another account) meanwhile: nothing is written.
        if (context !== ctx || await storage.getUserId() !== currentLocalOwner(ctx.userId)) return 'stop';
        const fresh = await getNoteById(owner, job.noteId);
        const stillThere = (await getVoiceRecordingsLocal(owner, job.noteId)).find((item) => item.id === job.recordingId);
        if (!fresh || fresh.deleted || !stillThere) return 'skip';

        const raw = result.text.trim();
        if (!raw) {
            // Silence: like the note, the recording stays without text and leaves the queue.
            await removePendingTranscription(owner, job.noteId, job.recordingId);
            return 'done';
        }
        // The note was opened meanwhile, or the words look like a request its AI
        // should carry out: the note takes the transcript from here.
        const agentRoute = job.micMode === 'force_text'
            ? null
            : await resolveVoiceAgentRoute({ signedIn: ctx.signedIn, protectedNote: false }).catch(() => null);
        if (isNoteOpen(job.noteId) || (agentRoute && looksLikeVoiceCommand(raw))) {
            handOffTranscript(job.recordingId, { noteId: job.noteId, result });
            skipped.add(job.recordingId);
            return 'done';
        }

        const words = (await getDictationCleanupEnabled()) ? cleanDictation(raw) : raw;
        const untitled = !(fresh.title || '').trim();
        const title = untitled ? sanitizeDisplayLabel(deriveTitleFromTranscript(words)) : '';
        await ctx.updateNote(job.noteId, {
            content: contentWithDictation(fresh.content || '', words),
            encrypted_transcription: raw,
            ...(title ? { title } : {}),
        });
        await saveVoiceRecordingLocal(owner, {
            ...stillThere,
            transcription: raw,
            timings: timingsFromTranscription(raw, result),
        });
        await removePendingTranscription(owner, job.noteId, job.recordingId);
        void ctx.refreshProfile().catch(() => undefined);
        return 'done';
    } catch (error) {
        console.warn('[Transcription] Background retry kept the recording queued', error);
        backoff.set(job.recordingId, nextBackoff(backoff.get(job.recordingId), Date.now()));
        return 'skip';
    } finally {
        endActive?.();
        release();
        if (sourceUri) await FileSystem.deleteAsync(sourceUri, { idempotent: true }).catch(() => undefined);
    }
};

const scheduleWake = (jobs: PendingTranscription[]) => {
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeTimer = null;
    const delay = nextWakeDelay(jobs, backoff, Date.now());
    if (delay === null) return;
    wakeTimer = setTimeout(() => {
        wakeTimer = null;
        if (!inBackground()) void flight.run();
    }, delay + 250);
};

const runPass = async () => {
    const ctx = context;
    if (!ctx || inBackground()) return;
    const owner = currentLocalOwner(ctx.userId);
    if (await storage.getUserId() !== owner) return;
    const all = await getPendingTranscriptions(owner);
    if (!all.length) return;
    try {
        if (!(await cloudAllowed()) || await isDeviceOffline()) return;
        const jobs = selectBackgroundRetryJobs(all, {
            now: Date.now(),
            backoff,
            busyRecordingIds: lockedRecordings(),
            openNoteIds: openNoteIds(),
            skippedRecordingIds: skipped,
        });
        for (let index = 0; index < jobs.length; index++) {
            if (context !== ctx || inBackground()) break;
            if (index > 0) await wait(BACKGROUND_RETRY_GAP_MS);
            if (await retryOne(ctx, owner, jobs[index]) === 'stop') break;
        }
    } finally {
        scheduleWake(await getPendingTranscriptions(owner).catch(() => []));
    }
};

const flight = createSingleFlight(runPass);

/** Asks for a background pass (several requests at once make one pass, then one more). */
export const requestPendingTranscriptionRetry = async (reason: 'start' | 'online' | 'foreground'): Promise<void> => {
    if (reason === 'online' && context) {
        const jobs = await getPendingTranscriptions(currentLocalOwner(context.userId)).catch(() => []);
        clearOfflineBackoff(backoff, jobs);
    }
    await flight.run();
};

/** Mounted once under the providers (navigation/RootNavigator). */
export const usePendingTranscriptionRetry = (): void => {
    const { userId, isAuthenticated, isGuest, refreshProfile } = useAuth();
    const { status } = useEncryption();
    const { updateNote, isHydrated } = useNotesContext();
    const ready = !!userId && status === 'ready' && isHydrated;
    const signedIn = isAuthenticated && !isGuest;

    // The current user and the latest functions, without restarting the listeners below.
    useEffect(() => {
        if (!ready || !userId) {
            context = null;
            return;
        }
        if (context?.userId === userId) {
            // Same object: a pass that started for this user keeps going.
            Object.assign(context, { signedIn, updateNote, refreshProfile });
            return;
        }
        backoff.clear();
        skipped.clear();
        context = { userId, signedIn, updateNote, refreshProfile };
    });

    useEffect(() => {
        if (!ready) return undefined;
        // Give the first screen and the first sync a moment.
        const startTimer = setTimeout(() => { void requestPendingTranscriptionRetry('start'); }, 4000);
        let wasOnline: boolean | null = null;
        const unsubscribeNet = NetInfo.addEventListener((state) => {
            // Right after Wi-Fi comes up reachability is still unknown: wait for a verdict.
            if (state.isConnected !== true || state.isInternetReachable === null) {
                if (state.isConnected === false) wasOnline = false;
                return;
            }
            const online = state.isInternetReachable !== false;
            if (online && wasOnline === false) void requestPendingTranscriptionRetry('online');
            wasOnline = online;
        });
        let previousAppState = AppState.currentState;
        const appStateSub = AppState.addEventListener('change', (next) => {
            if (next === 'active' && previousAppState !== 'active') void requestPendingTranscriptionRetry('foreground');
            previousAppState = next;
        });
        return () => {
            clearTimeout(startTimer);
            unsubscribeNet();
            appStateSub.remove();
            if (wakeTimer) clearTimeout(wakeTimer);
            wakeTimer = null;
        };
    }, [ready, userId]);
};
