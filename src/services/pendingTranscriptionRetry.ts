/**
 * Recordings saved without text (no network, a dropped upload, the app closed
 * mid-way) are transcribed again without opening their note: when the app
 * starts, when the network is back and when the app returns to the screen.
 *
 * One recording at a time, with a pause between them and a growing pause after
 * a failure (utils/pendingRetryPlan). Only the cloud, only with the cloud AI
 * permission already given (no dialog from here), never for protected, hidden
 * or unreadable ("[Encrypted]") notes, private notes without "allow AI",
 * "transcribe on this phone", a local AI provider, meetings or recordings
 * meant for another version: those stay for the note. Used-up minutes and a
 * missing model wait for the person.
 *
 * The words go into the note as the note's own plain-text retry puts them
 * (cleaned, at the end of the original, a title from them if it had none),
 * through useNotes.updateNoteWith: built from the note as saved right then,
 * after every check from the start of the pass is made again (deleted, locked,
 * unreadable on this phone, protected, hidden, private without "allow AI", the
 * account). They are saved with the recording first, so a crash never inserts
 * them twice (utils/pendingRetryPlan commitTranscript).
 *
 * Words that sound like a request for the AI ("make a list of…") are not
 * pasted: the transcript is kept, encrypted, with the queue entry
 * ('awaitingNote', services/handedOffTranscripts) and the note runs it through
 * its AI when opened, without sending the audio again - also after a restart;
 * the background never sends such a recording again. A note open in an editor
 * is left to that editor; one opened (or locked…) while its recording was being
 * transcribed gets the transcript kept the same way.
 *
 * Android: a recording of 30 s or more holds the transcription foreground
 * service from the decryption on (services/transcriptionForeground), taken
 * while the app is in front, so leaving mid-upload does not get it killed; a
 * refused start marks the note, and on return (services/transcriptionResume)
 * that note's pauses are cleared and a pass is asked for ('resume').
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
import type { NoteUpdateBuilder } from '../hooks/useNotes';
import { keepTranscriptForNote } from './handedOffTranscripts';
import {
    beginTranscription,
    getPendingTranscriptions,
    lockedRecordings,
    markPendingTranscriptionFailed,
    isNoteOpen,
    openNoteIds,
    removePendingTranscription,
    repeatHandOff,
    tryLockRecording,
    type PendingTranscription,
} from './pendingTranscriptions';
import { ON_DEVICE_MODEL_REQUIRED, transcribeAudio } from './TranscriptionService';
import { holdTranscriptionKeepAlive, shouldKeepAliveForRecording } from './transcriptionForeground';
import { watchTranscriptionForResume } from './transcriptionResume';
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
    backgroundMayWriteNote,
    classifyAttempt,
    clearOfflineBackoff,
    commitTranscript,
    createSingleFlight,
    isLimitOrAuthFailure,
    isRateLimited,
    nextBackoff,
    nextWakeDelay,
    pendingEntryAction,
    selectBackgroundRetryJobs,
    type RetryBackoff,
} from '../utils/pendingRetryPlan';

type Context = {
    userId: string;
    signedIn: boolean;
    updateNoteWith: (id: string, build: NoteUpdateBuilder) => Promise<Note | null>;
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

/** The settings allow a cloud upload made by the app on its own. */
const cloudAllowed = async (): Promise<boolean> => {
    if (await getOnDeviceTranscription()) return false;
    const provider = await getAIProvider();
    return provider !== 'local_whisper' && provider !== 'local_llm' && provider !== 'local';
};

type JobResult = 'done' | 'skip' | 'stop';

/** The background may send this note's audio and put words into it (utils/pendingRetryPlan). */
const mayWriteNote = (note: Note | null): Promise<boolean> => backgroundMayWriteNote(note, getPrivateAIAllowed);

/** Still the account the pass started for (no sign-out or switch meanwhile). */
const sameAccount = async (ctx: Context): Promise<boolean> =>
    context === ctx && await storage.getUserId() === currentLocalOwner(ctx.userId);

const retryOne = async (ctx: Context, owner: string, job: PendingTranscription): Promise<JobResult> => {
    const release = tryLockRecording(job.recordingId);
    if (!release) return 'skip';
    let endActive: (() => void) | null = null;
    let endKeepAlive: (() => void) | null = null;
    let sourceUri: string | undefined;
    try {
        if (!(await mayWriteNote(await getNoteById(owner, job.noteId)))) {
            skipped.add(job.recordingId);
            return 'skip';
        }
        const recording = (await getVoiceRecordingsLocal(owner, job.noteId)).find((item) => item.id === job.recordingId);
        if (!recording) {
            skipped.add(job.recordingId);
            return 'skip';
        }
        const action = pendingEntryAction({ recordingHasText: !!recording.transcription?.trim(), transcriptKept: !!job.transcript });
        // Text already saved with the recording (it is saved before the note is
        // written): the entry goes, nothing is sent or inserted again.
        if (action === 'drop') {
            await removePendingTranscription(owner, job.noteId, job.recordingId);
            return 'done';
        }
        // The transcript waits for the note: never sent again.
        if (action === 'leaveForNote') {
            skipped.add(job.recordingId);
            return 'skip';
        }
        if (isNoteOpen(job.noteId)) return 'skip';

        // Android: a long one keeps the foreground service from here (the pass
        // runs only in front, so the start is allowed) through the upload.
        if (shouldKeepAliveForRecording(recording.duration)) {
            const hold = holdTranscriptionKeepAlive();
            const stopResumeWatch = watchTranscriptionForResume(owner, job.noteId);
            endKeepAlive = () => {
                hold.release();
                stopResumeWatch();
            };
        }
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
            limitOrAuth: !result.success && isLimitOrAuthFailure(result),
            // The same request still runs on the server (an earlier attempt): later.
            rateLimited: !result.success && (isRateLimited(result) || result.errorCode === 'idempotency_request_in_progress'),
        });
        if (outcome.kind === 'noConsent') return 'stop';
        if (outcome.kind !== 'done') {
            if (outcome.kind === 'later') backoff.set(job.recordingId, nextBackoff(backoff.get(job.recordingId), Date.now()));
            await markPendingTranscriptionFailed(owner, job.noteId, job.recordingId, outcome.failure).catch(() => undefined);
            return outcome.stopPass ? 'stop' : 'skip';
        }
        backoff.delete(job.recordingId);

        // Signed out (or another account) meanwhile: nothing is written.
        if (!(await sameAccount(ctx))) return 'stop';
        const stillThere = (await getVoiceRecordingsLocal(owner, job.noteId)).find((item) => item.id === job.recordingId);
        if (!stillThere) return 'skip';

        const raw = result.text.trim();
        if (!raw) {
            // Silence: like the note, the recording stays without text and leaves the queue.
            await removePendingTranscription(owner, job.noteId, job.recordingId);
            return 'done';
        }
        // From here the words exist: whatever happens, they are not sent again.
        const keepForNote = async () => {
            await keepTranscriptForNote(owner, job, result);
            skipped.add(job.recordingId);
        };
        // The note was opened meanwhile, or the words look like a request its AI
        // should carry out: the note takes the transcript from its queue entry.
        const agentRoute = job.micMode === 'force_text'
            ? null
            : await resolveVoiceAgentRoute({ signedIn: ctx.signedIn, protectedNote: false }).catch(() => null);
        if (isNoteOpen(job.noteId) || (agentRoute && looksLikeVoiceCommand(raw))) {
            await keepForNote();
            return 'done';
        }

        const words = (await getDictationCleanupEnabled()) ? cleanDictation(raw) : raw;
        const timings = timingsFromTranscription(raw, result);
        // Runs inside the note's write queue on the copy about to be replaced:
        // every check from the start again, the text built from that copy.
        const build: NoteUpdateBuilder = async (latest) => {
            if (!(await sameAccount(ctx)) || isNoteOpen(job.noteId) || !(await mayWriteNote(latest))) return null;
            const untitled = !(latest.title || '').trim();
            const title = untitled ? sanitizeDisplayLabel(deriveTitleFromTranscript(words)) : '';
            return {
                content: contentWithDictation(latest.content || '', words),
                encrypted_transcription: raw,
                ...(title ? { title } : {}),
            };
        };
        await commitTranscript({
            markTranscribed: () => saveVoiceRecordingLocal(owner, { ...stillThere, transcription: raw, timings }),
            insert: async () => !!(await ctx.updateNoteWith(job.noteId, build)),
            keepForNote,
            unmarkTranscribed: () => saveVoiceRecordingLocal(owner, { ...stillThere, transcription: undefined, timings: undefined }),
            dequeue: () => removePendingTranscription(owner, job.noteId, job.recordingId),
        });
        void ctx.refreshProfile().catch(() => undefined);
        return 'done';
    } catch (error) {
        console.warn('[Transcription] Background retry kept the recording queued', error);
        backoff.set(job.recordingId, nextBackoff(backoff.get(job.recordingId), Date.now()));
        return 'skip';
    } finally {
        endActive?.();
        endKeepAlive?.();
        release();
        // A note opened meanwhile could not take the transcript handed to it
        // while the recording was still held here: tell it again now.
        repeatHandOff(job.recordingId);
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
export const requestPendingTranscriptionRetry = async (
    reason: 'start' | 'online' | 'foreground' | 'resume',
    /** 'resume': the note whose transcription was interrupted (not failed): no pause for it. */
    noteId?: string,
): Promise<void> => {
    if (reason === 'online' && context) {
        const jobs = await getPendingTranscriptions(currentLocalOwner(context.userId)).catch(() => []);
        clearOfflineBackoff(backoff, jobs);
    }
    if (reason === 'resume' && noteId && context) {
        const jobs = await getPendingTranscriptions(currentLocalOwner(context.userId), noteId).catch(() => []);
        for (const job of jobs) backoff.delete(job.recordingId);
    }
    await flight.run();
};

/** Mounted once under the providers (navigation/RootNavigator). */
export const usePendingTranscriptionRetry = (): void => {
    const { userId, isAuthenticated, isGuest, refreshProfile } = useAuth();
    const { status } = useEncryption();
    const { updateNoteWith, isHydrated } = useNotesContext();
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
            Object.assign(context, { signedIn, updateNoteWith, refreshProfile });
            return;
        }
        backoff.clear();
        skipped.clear();
        context = { userId, signedIn, updateNoteWith, refreshProfile };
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
