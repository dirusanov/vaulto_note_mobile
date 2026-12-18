/**
 * "Allow cloud AI?" answered with Cancel after a recording is not an error: the
 * audio is already saved (encrypted on the phone), and the person has chosen
 * not to send it. What happens next is theirs to pick, and the recording stays
 * in the queue ('declined') so it can still get text later from its card or
 * note. Pure, no imports: tested under node.
 *
 * The consent question itself (its wording, when it is asked) is not decided
 * here: only what follows a "no".
 */

/** What the person can do with a recording they did not let go to the cloud. */
export type RefusalChoice =
    /** The speech model is on the phone: transcribe there right away. */
    | 'onDevice'
    /** No model yet: download it (its size is shown), then transcribe there. */
    | 'downloadModel'
    /** Asked again, this time it may be allowed (the usual consent question). */
    | 'allowCloud'
    /** Nothing more now: the audio stays, without text, and can be transcribed later. */
    | 'audioOnly';

export type RefusalContext = {
    /** This build can run speech on the phone at all (not web, the module is there). */
    onDeviceSupported: boolean;
    /** The speech model's file is on the phone (even if local models are switched off). */
    modelDownloaded: boolean;
    /** Bytes of the model that would be downloaded; null when it does not fit or is unknown. */
    modelBytes: number | null;
    /** No internet right now: a download cannot start. */
    offline: boolean;
};

/**
 * The choices offered, in the order the dialog lists them: the main one (the
 * phone) last, as AppAlert draws the last button as the primary one, "audio
 * only" first as the quiet cancel button.
 */
export const choicesAfterCloudRefusal = (context: RefusalContext): RefusalChoice[] => {
    const choices: RefusalChoice[] = ['audioOnly', 'allowCloud'];
    if (context.onDeviceSupported) {
        if (context.modelDownloaded) choices.push('onDevice');
        else if (!context.offline && context.modelBytes !== null && context.modelBytes > 0) choices.push('downloadModel');
    }
    return choices;
};

/**
 * After an attempt that ended without text: was it the cloud permission being
 * refused (or never given), as opposed to a real failure? Only then is the
 * recording kept as 'declined' and no error is shown.
 */
export const isCloudRefusal = (result: { success: boolean; errorKind?: string }): boolean =>
    !result.success && result.errorKind === 'cloudConsent';

/**
 * How the person is told about a refusal right after recording: the choice
 * dialog when they just answered the question themselves (the recording flow,
 * "Retry" in the note asks anew and only a short note follows a second "no"),
 * nothing at all for a silent retry (opening the note, the network coming back).
 */
export const refusalNotice = (attempt: { silent: boolean; firstAsk: boolean }): 'choices' | 'toast' | 'none' => {
    if (attempt.silent) return 'none';
    return attempt.firstAsk ? 'choices' : 'toast';
};

/**
 * Where a recording the person kept from the cloud may be transcribed without
 * being asked again (the note retrying its queue when opened, the model just
 * downloaded): only on the phone, and only with the speech model ready there
 * (downloaded and local models on). Never the cloud, not even after the
 * permission was given later for something else: that "no" was about this
 * recording. The background retry leaves such recordings alone altogether
 * (utils/pendingRetryPlan isBackgroundRetryable).
 */
export const declinedRetryRoute = (context: { localSpeechReady: boolean }): 'device' | null =>
    context.localSpeechReady ? 'device' : null;

/**
 * Where a recording that waits only for the cloud AI permission ('consent':
 * nobody was asked, unlike 'declined') may be transcribed without asking:
 * the cloud once a permission is stored, else the phone with its model ready,
 * else nowhere (nothing is sent, not even the question to the server which AI
 * it uses). Read on the phone only (services/cloudAIConsent).
 */
export const consentWaitRetryRoute = (context: { cloudConsent: boolean; localSpeechReady: boolean }): 'cloud' | 'device' | null => {
    if (context.cloudConsent) return 'cloud';
    return context.localSpeechReady ? 'device' : null;
};

/** Where the speech model download was opened from. */
export type ModelDownloadEntry =
    /** "Transcribe on this phone · download {{size}}" in the dialog after a refused cloud. */
    | 'refusalChoice'
    /** "Download model" on the note's banner for a recording without text. */
    | 'pendingBanner'
    /** A protected or private recording that can only be transcribed on the phone. */
    | 'modelRequired'
    /** The offer of speech without internet, live dictation. */
    | 'offer';

/**
 * Whether the download dialog ("Speech without internet", its size, Not now /
 * Download) asks first, or starts the download at once. It asks wherever it is
 * the first mention of a download of that size. After a refused cloud the person
 * has just picked a button that already says "download 190 MB": asking again is
 * a redundant second step, so the download starts (progress and Cancel shown).
 */
export const modelDownloadStart = (entry: ModelDownloadEntry): 'confirm' | 'start' =>
    entry === 'refusalChoice' ? 'start' : 'confirm';
