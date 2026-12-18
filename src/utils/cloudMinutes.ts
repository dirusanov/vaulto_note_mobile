/**
 * What the recorder says about cloud speech-to-text minutes, so a limit is
 * never a surprise after the recording (competitor complaints, 2026-12-17).
 * Pure, so it can be tested against the real routing:
 *
 * - The gateway (usage_service.resolve_transcription_charge_seconds) refuses a
 *   recording longer than the balance as a whole (403 transcription_exhausted),
 *   except a clip of up to a minute while any balance is left. Nothing is cut.
 * - TranscriptionService then hands the recording to the phone's speech model
 *   when it is ready (`MicRoute.cloudFallback`); otherwise the audio is kept
 *   without text, queued for another try, and the limit sheet offers sign-in,
 *   Pro or the model.
 * - Meetings are sent in parts; each part follows the same rule.
 */

/** A clip this short goes through on any balance left (gateway grace window). */
export const CLOUD_GRACE_SECONDS = 60;
/** At or under this, the balance is worth a word before recording. */
export const CLOUD_LOW_SECONDS = 3 * 60;
/** Above this the allowance is effectively unlimited (UsageCard reads it the same way). */
export const CLOUD_UNLIMITED_SECONDS = 360000;

export type CloudPlan = 'guest' | 'free' | 'trial' | 'pro';

/**
 * What happens once the cloud says no:
 * - device: the downloaded speech model makes the text, free;
 * - model_or_sign_in / model_or_pro / model: the audio is kept without text
 *   until there is a model on the phone, or more minutes (sign in, Pro, the
 *   next monthly refill for Pro).
 */
export type CloudNext = 'device' | 'model_or_sign_in' | 'model_or_pro' | 'model';

export type CloudMinutesNotice =
    /** Before and during a recording: little cloud time left. */
    | { kind: 'low'; minutes: number; next: CloudNext }
    /** Nothing left: this recording will not be transcribed in the cloud. */
    | { kind: 'used_up'; next: CloudNext }
    /** This recording is already longer than what is left. */
    | { kind: 'over'; minutes: number; next: CloudNext };

export interface CloudProfile {
    transcription_remaining_seconds?: number | null;
    transcription_total_seconds?: number | null;
    plan?: string | null;
    is_pro?: boolean;
    is_pro_trial?: boolean;
}

export const cloudPlanOf = (profile: CloudProfile | null | undefined, isGuest: boolean): CloudPlan => {
    if (isGuest) return 'guest';
    if (profile?.is_pro_trial) return 'trial';
    if (profile?.is_pro || (profile?.plan ?? '').toLowerCase() === 'pro') return 'pro';
    return 'free';
};

export const cloudNextOf = (plan: CloudPlan, fallbackReady: boolean): CloudNext => {
    if (fallbackReady) return 'device';
    if (plan === 'guest') return 'model_or_sign_in';
    if (plan === 'pro') return 'model';
    return 'model_or_pro';
};

export interface CloudMinutesInput {
    profile: CloudProfile | null | undefined;
    isGuest: boolean;
    /** Only Vaulto cloud speech spends minutes ('cloud' in utils/micRoute). */
    route: string | null | undefined;
    /** The phone's speech model takes over when the cloud refuses. */
    fallbackReady: boolean;
    /** Seconds recorded so far (0 before the start). */
    recordedSeconds: number;
    /** The longest this recording can get (a note's 5 min, a meeting's hour). */
    limitSeconds: number;
}

/** Null when there is nothing worth saying: the usual case. */
export const cloudMinutesNotice = (input: CloudMinutesInput): CloudMinutesNotice | null => {
    if (input.route !== 'cloud') return null;
    const remaining = Number(input.profile?.transcription_remaining_seconds);
    if (input.profile?.transcription_remaining_seconds == null || !Number.isFinite(remaining)) return null;
    const total = Number(input.profile?.transcription_total_seconds);
    if (Number.isFinite(total) && total > CLOUD_UNLIMITED_SECONDS) return null;

    const next = cloudNextOf(cloudPlanOf(input.profile, input.isGuest), input.fallbackReady);
    if (remaining <= 0) return { kind: 'used_up', next };
    const minutes = Math.floor(remaining / 60);
    const recorded = Math.max(0, input.recordedSeconds || 0);
    if (recorded > Math.max(remaining, CLOUD_GRACE_SECONDS)) return { kind: 'over', minutes, next };
    // Enough for the longest recording possible here: say nothing.
    if (remaining > CLOUD_LOW_SECONDS && remaining >= input.limitSeconds) return null;
    return { kind: 'low', minutes, next };
};
