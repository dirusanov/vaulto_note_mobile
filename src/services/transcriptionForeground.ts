import i18n from 'i18next';
import { NativeModules, Platform } from 'react-native';
import { createTranscriptionKeepAlive, KeepAliveNative } from '../utils/transcriptionKeepAlive';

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

export { shouldKeepAliveForUpload } from '../utils/transcriptionKeepAlive';
