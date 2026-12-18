/**
 * Whether a recording keeps going with the screen off or the app in the
 * background.
 *
 * Android keeps the microphone through expo-audio's foreground service
 * (type "microphone"). Since Android 13 a foreground service starts without
 * POST_NOTIFICATIONS too: its notification is then only hidden from the shade
 * (still listed in the Task Manager, and the system microphone indicator stays).
 * Our expo-audio patch removes the library's own check that refused to record
 * without the permission. So a "no" to notifications must not turn background
 * recording off: before, it silently paused every recording once the screen went
 * off (the 1-star Play review "does not record with the screen off").
 *
 * Recording never asks for the notification permission either: on the first
 * recording it was a second system dialog right after the microphone one, with
 * nothing to explain it. Notifications are asked, with an explanation first,
 * only where they are needed: a task reminder or the weekly summary
 * (services/notifications.ts). Once granted there, the "recording" notification
 * shows as well.
 */
export interface BackgroundRecordingInput {
    platform: string;
}

export interface BackgroundRecordingPlan {
    /** Pass to setAudioModeAsync({ allowsBackgroundRecording }). */
    background: boolean;
    /** Ask for the notification permission when a recording starts: never. */
    askNotifications: false;
}

export function backgroundRecordingPlan(input: BackgroundRecordingInput): BackgroundRecordingPlan {
    return {
        background: input.platform === 'android' || input.platform === 'ios',
        askNotifications: false,
    };
}
