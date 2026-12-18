/**
 * Whether a recording keeps going with the screen off or the app in the
 * background, and whether to ask for the notification permission first.
 *
 * Android keeps the microphone through expo-audio's foreground service
 * (type "microphone"). Since Android 13 a foreground service starts without
 * POST_NOTIFICATIONS too: its notification is then only hidden from the shade
 * (still listed in the Task Manager, and the system microphone indicator stays).
 * Our expo-audio patch removes the library's own check that refused to record
 * without the permission. So a "no" to notifications must not turn background
 * recording off: before, it silently paused every recording once the screen went
 * off (the 1-star Play review "does not record with the screen off").
 */
export interface BackgroundRecordingInput {
    platform: string;
    /** Android API level (Platform.Version); ignored elsewhere. */
    apiLevel: number;
    notificationsGranted: boolean;
    /** The notification permission was already asked once (asked once ever). */
    askedBefore: boolean;
}

export interface BackgroundRecordingPlan {
    /** Pass to setAudioModeAsync({ allowsBackgroundRecording }). */
    background: boolean;
    /** Ask for POST_NOTIFICATIONS now, so the "recording" notification is visible. */
    askNotifications: boolean;
}

export function backgroundRecordingPlan(input: BackgroundRecordingInput): BackgroundRecordingPlan {
    const background = input.platform === 'android' || input.platform === 'ios';
    const needsPermission = input.platform === 'android' && input.apiLevel >= 33;
    return {
        background,
        askNotifications: needsPermission && !input.notificationsGranted && !input.askedBefore,
    };
}
