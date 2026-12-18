import i18n from 'i18next';
import { AppState, NativeModules, Platform } from 'react-native';
import { createTranscriptionKeepAlive, KeepAliveHold, KeepAliveNative, shouldKeepAliveForSharedAudio } from '../utils/transcriptionKeepAlive';

/**
 * Android: a foreground service (type dataSync) with a "Transcribing note… N%"
 * notification and a partial wake lock while a recording becomes text on the
 * phone or a long one is uploaded. Without it the system kills or freezes the
 * backgrounded app and the transcription is lost
 * (android/.../TranscriptionForegroundService.kt).
 *
 * iOS and builds without the module: no-op. No notification permission is asked
 * for: without it Android still runs the service, the notification is just hidden.
 */

type NativeTranscriptionForeground = {
    start: (title: string, text: string, progress: number) => Promise<boolean>;
    update: (title: string, text: string, progress: number) => Promise<boolean>;
    stop: () => Promise<boolean>;
};

const resolveModule = (): NativeTranscriptionForeground | null => {
    if (Platform.OS !== 'android') return null;
    const module = (NativeModules as Record<string, unknown>).TranscriptionForeground as
        | NativeTranscriptionForeground
        | undefined;
    return module && typeof module.start === 'function' ? module : null;
};

const copy = (progress: number | null) => ({
    title: i18n.t('voice.bgTranscribing', 'Transcribing note…'),
    text: progress === null
        ? i18n.t('voice.bgTranscribingHint', 'Keeps going if you leave the app')
        : i18n.t('voice.bgTranscribingProgress', { percent: progress, defaultValue: '{{percent}}% done' }),
});

const nativeAdapter = (): KeepAliveNative | null => {
    const module = resolveModule();
    if (!module) return null;
    return {
        start: (progress) => {
            const { title, text } = copy(progress);
            return module.start(title, text, progress ?? -1);
        },
        update: (progress) => {
            const { title, text } = copy(progress);
            return module.update(title, text, progress ?? -1);
        },
        stop: () => module.stop(),
    };
};

const keepAlive = createTranscriptionKeepAlive(nativeAdapter);

/** Keeps the app alive for the length of `task`; `progress` takes Whisper's 0-100. */
export const withTranscriptionKeepAlive = keepAlive.run;

/**
 * Holds the service from now until `release()`: taken as soon as a recording or
 * a shared file arrives, while the app is surely in front (a start from the
 * background is refused on Android 12+), and kept through saving, conversion,
 * model loading and the transcription itself.
 */
export const holdTranscriptionKeepAlive = (): KeepAliveHold => keepAlive.acquire();

/** Listens for a refused start (the work then runs unprotected); returns the unsubscribe. */
export const onTranscriptionKeepAliveRefused = keepAlive.onRefused;

/** Some transcription work in this process still holds the service. */
export const isTranscriptionKeepAliveHeld = (): boolean => keepAlive.holders() > 0;

// Back in front, a start refused in the background is allowed: the work still
// running (the process was frozen, not killed) gets its protection after all.
if (Platform.OS === 'android') {
    AppState.addEventListener('change', (state) => {
        if (state === 'active') void keepAlive.retryStart();
    });
}

/**
 * "Share -> Vaulto" with audio: each shared file (keyed by its path) is held
 * from the moment it is taken until its note screen takes over
 * (`releaseSharedAudioKeepAlive(path)` after taking its own hold), or two
 * minutes at most should it never get there. Keyed, so two files shared one
 * after the other each keep their own hold until their own note has it.
 */
const sharedHolds = new Map<string, { hold: KeepAliveHold; timer: ReturnType<typeof setTimeout> }>();
const SHARED_HOLD_MAX_MS = 2 * 60 * 1000;

export const holdSharedAudioKeepAlive = (key: string): void => {
    releaseSharedAudioKeepAlive(key);
    const hold = keepAlive.acquire();
    sharedHolds.set(key, { hold, timer: setTimeout(() => releaseSharedAudioKeepAlive(key), SHARED_HOLD_MAX_MS) });
};

export const hasSharedAudioKeepAlive = (key: string | undefined | null): boolean =>
    !!key && sharedHolds.has(key);

/** Call after the note screen took its own hold: the service keeps running. */
export function releaseSharedAudioKeepAlive(key: string | undefined | null): void {
    if (!key) return;
    const entry = sharedHolds.get(key);
    if (!entry) return;
    sharedHolds.delete(key);
    clearTimeout(entry.timer);
    entry.hold.release();
}

/**
 * The shared file's length is known: a short one (under 30 s, like a short
 * recording) drops its hold at once, so its note screen takes none and no
 * "Keeps going if you leave the app" notification is shown for it. An unknown
 * length keeps the hold.
 */
export function settleSharedAudioKeepAlive(key: string | undefined | null, durationSeconds: number): void {
    if (!shouldKeepAliveForSharedAudio(durationSeconds)) releaseSharedAudioKeepAlive(key);
}

export { shouldKeepAliveForRecording, shouldKeepAliveForUpload } from '../utils/transcriptionKeepAlive';
