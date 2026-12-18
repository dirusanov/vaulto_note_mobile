/**
 * A transcript the background retry got but left for its note (the words
 * sound like a request for the note's AI, or the note could not be written at
 * the time). It is kept with the recording's queue entry, encrypted with the
 * device key like the recording's own transcript, so the note inserts it when
 * opened - even after the app was closed - and the audio is never sent again.
 */
import { decrypt, encryptForDevice } from '../crypto/encryption';
import type { TranscriptionResult } from './TranscriptionService';
import {
    getPendingTranscriptions,
    handOffTranscript,
    keepPendingTranscript,
    takeHandedOffTranscript,
    type PendingTranscription,
} from './pendingTranscriptions';

/** What is kept: the words and their timings, never an error. */
const keptPart = (result: TranscriptionResult): TranscriptionResult => ({
    text: result.text,
    success: true,
    ...(result.segments ? { segments: result.segments } : {}),
    ...(result.segmentsSource ? { segmentsSource: result.segmentsSource } : {}),
    ...(result.durationSeconds ? { durationSeconds: result.durationSeconds } : {}),
    ...(result.language ? { language: result.language } : {}),
});

/**
 * Keeps the transcript for the note and tells an open note to take it.
 * False when the recording left the queue meanwhile (nothing is kept then).
 */
export const keepTranscriptForNote = async (
    owner: string,
    job: { noteId: string; recordingId: string },
    result: TranscriptionResult,
): Promise<boolean> => {
    const ciphertext = await encryptForDevice(JSON.stringify(keptPart(result)));
    const kept = await keepPendingTranscript(owner, job.noteId, job.recordingId, ciphertext);
    if (kept) handOffTranscript(job.recordingId, { noteId: job.noteId, result: keptPart(result) });
    return kept;
};

const parseKept = (plaintext: string): TranscriptionResult | null => {
    const value: unknown = JSON.parse(plaintext);
    if (!value || typeof value !== 'object') return null;
    const result = value as Partial<TranscriptionResult>;
    if (typeof result.text !== 'string' || !result.text.trim()) return null;
    return { ...(result as TranscriptionResult), success: true, error: undefined, errorKind: undefined };
};

/**
 * The transcript kept for this recording, or null (none, or it can no longer
 * be read: the note then transcribes the recording as usual). It stays kept
 * until the note removes the queue entry after inserting it.
 */
export const takeTranscriptForNote = async (
    owner: string | null | undefined,
    recordingId: string,
    entry?: Pick<PendingTranscription, 'recordingId' | 'transcript'> | null,
): Promise<TranscriptionResult | null> => {
    const inMemory = takeHandedOffTranscript(recordingId);
    if (inMemory) return inMemory;
    let ciphertext = entry?.recordingId === recordingId ? entry.transcript : undefined;
    if (!ciphertext && owner) {
        ciphertext = (await getPendingTranscriptions(owner).catch(() => []))
            .find((item) => item.recordingId === recordingId && item.transcript)?.transcript;
    }
    if (!ciphertext) return null;
    try {
        return parseKept(await decrypt(ciphertext));
    } catch (error) {
        console.warn('[Transcription] A kept transcript could not be read; the recording is transcribed again', error);
        return null;
    }
};
