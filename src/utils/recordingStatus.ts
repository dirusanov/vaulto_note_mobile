/**
 * What is going on with a note's recordings that have no text yet, in one
 * word the list card and the note can show. The audio itself is always saved
 * (encrypted on the phone) before any transcription starts; these states only
 * say where its text is. Pure, no imports: tested under node.
 */

/** Why the last attempt left a recording without text (stored with its queue entry). */
export type RecordingFailure = 'offline' | 'network' | 'limit' | 'model' | 'error'
    /** Not a failure: the person did not let it go to the cloud (utils/cloudRefusal); kept as audio only. */
    | 'declined'
    /**
     * Not a failure either: there is no cloud AI permission yet and nobody was
     * asked (a background or silent retry never asks). Shown like 'declined'
     * (audio only, the same choices), but unlike a "no" it goes to the cloud on
     * its own once the permission is given (utils/pendingRetryPlan).
     */
    | 'consent'
    /** Not a failure: the text is there (kept encrypted) and the note inserts it when opened. */
    | 'awaitingNote';

export type RecordingStatus =
    /** Text is being made right now (cloud or on the phone). */
    | 'transcribing'
    /** No internet and no speech model on the phone: it waits for the network. */
    | 'waitingNetwork'
    /** Tried and failed (server error, minutes used up): needs a retry. */
    | 'failed'
    /** Only the phone may transcribe it (protected note, "on this device") and there is no model. */
    | 'needsModel'
    /** The text is ready and waits for the note to be opened (a request for its AI, or it was busy). */
    | 'awaitingNote'
    /** Kept as audio only: the person did not allow the cloud; it can be transcribed on the phone or the cloud allowed. */
    | 'audioOnly'
    /** Saved, not tried yet or interrupted (the app was closed mid-way): opening the note retries it. */
    | 'queued';

export type PendingRecordingInfo = { noteId: string; recordingId: string; failure?: RecordingFailure };

export type RecordingStatusInput = {
    /** Queue entries: recordings saved without text yet. */
    pending: PendingRecordingInfo[];
    /** Recordings being transcribed right now in this app session. */
    activeRecordingIds: ReadonlySet<string>;
    /** The device definitely has no internet. */
    offline: boolean;
    /** The phone could transcribe without the network (a speech model is ready). */
    canTranscribeOnDevice: boolean;
};

export const isRecordingFailure = (value: unknown): value is RecordingFailure =>
    value === 'offline' || value === 'network' || value === 'limit' || value === 'model' || value === 'error' || value === 'awaitingNote' || value === 'declined' || value === 'consent';

/** The state of one recording still waiting for text. */
export const recordingStatusOf = (
    item: PendingRecordingInfo,
    { activeRecordingIds, offline, canTranscribeOnDevice }: Omit<RecordingStatusInput, 'pending'>,
): RecordingStatus => {
    if (activeRecordingIds.has(item.recordingId)) return 'transcribing';
    if (item.failure === 'model') return 'needsModel';
    // Nothing is sent any more, so the network does not matter.
    if (item.failure === 'awaitingNote') return 'awaitingNote';
    // The person's choice (or a permission nobody was asked for yet), not
    // something that waits for the network.
    if (item.failure === 'declined' || item.failure === 'consent') return 'audioOnly';
    // Offline without a model nothing can happen until the network is back,
    // whatever the last attempt said.
    if (offline && !canTranscribeOnDevice) return 'waitingNetwork';
    if (item.failure === 'limit' || item.failure === 'error') return 'failed';
    // A dropped connection or "offline" while online now (or the phone can do it):
    // the next attempt is expected to work.
    return 'queued';
};

// The most useful thing to say about a note with several such recordings.
const PRIORITY: RecordingStatus[] = ['transcribing', 'failed', 'needsModel', 'waitingNetwork', 'awaitingNote', 'audioOnly', 'queued'];

/** One status per note id, only for notes that have a recording without text. */
export const noteRecordingStatuses = (input: RecordingStatusInput): Map<string, RecordingStatus> => {
    const result = new Map<string, RecordingStatus>();
    for (const item of input.pending) {
        const status = recordingStatusOf(item, input);
        const current = result.get(item.noteId);
        if (!current || PRIORITY.indexOf(status) < PRIORITY.indexOf(current)) result.set(item.noteId, status);
    }
    return result;
};

/** The failure to remember after an attempt that left the recording without text. */
export const recordingFailureFor = ({ offline, networkError, limitOrAuth, modelRequired, cloudRefused, consentAsked = true }: {
    /** The cloud AI permission was refused (or not given): kept as audio only. */
    cloudRefused?: boolean;
    /**
     * The person was shown "Allow cloud AI?" in this attempt. Without it (a
     * silent retry) a missing permission is not their "no": 'consent'.
     */
    consentAsked?: boolean;
    offline: boolean;
    networkError: boolean;
    limitOrAuth: boolean;
    modelRequired: boolean;
}): RecordingFailure => {
    if (cloudRefused) return consentAsked ? 'declined' : 'consent';
    if (modelRequired) return 'model';
    if (offline) return 'offline';
    if (networkError) return 'network';
    if (limitOrAuth) return 'limit';
    return 'error';
};
