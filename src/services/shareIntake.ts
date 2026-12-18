import { useEffect, useRef } from 'react';
import { StackActions } from '@react-navigation/native';
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import { navigationRef } from '../navigation/deepLinks';
import { readAudioDuration, recordIntake, releaseIntake, takeInSharedAudio } from './recordingIntake';
import { haptics } from '../utils/haptics';
import { holdSharedAudioKeepAlive, releaseSharedAudioKeepAlive, settleSharedAudioKeepAlive } from './transcriptionForeground';

type SharedPayload =
    | { kind: 'text'; text: string; subject?: string | null }
    | { kind: 'audio'; path: string; mimeType?: string | null; name?: string | null };

const native = NativeModules.VaultoShareIntent as
    | { takePendingShare: () => Promise<SharedPayload | null> }
    | undefined;

const SUBJECT_MAX = 100;

/**
 * "Share -> Vaulto": text from another app becomes a new note (its subject, if
 * any, the title); an audio file goes through the normal recording flow, so it
 * is transcribed and kept as a playable card.
 */
export const useShareIntake = (
    createNote: (data: { title?: string; content: string }) => Promise<{ id: string }>,
) => {
    const busyRef = useRef(false);

    useEffect(() => {
        if (Platform.OS !== 'android' || !native?.takePendingShare) return;

        const consume = async () => {
            if (busyRef.current) return;
            busyRef.current = true;
            let heldPath: string | null = null;
            let audioPath: string | null = null;
            try {
                const payload = await native.takePendingShare();
                if (!payload) return;
                if (payload.kind === 'audio') {
                    // Before anything slow: moved out of the cache and written down,
                    // so a killed app finishes the import at the next start
                    // (services/recordingIntake) instead of losing the file.
                    audioPath = await takeInSharedAudio(payload.path, payload.mimeType);
                    // Copying, converting and transcribing a shared file takes a minute or
                    // more, and users often leave right after sharing. Android lets the
                    // foreground service start only now, while Vaulto is in front.
                    heldPath = audioPath;
                    holdSharedAudioKeepAlive(audioPath);
                }
                // The navigator mounts a moment after the providers.
                for (let attempt = 0; attempt < 30 && !navigationRef.isReady(); attempt += 1) {
                    await new Promise((resolve) => setTimeout(resolve, 100));
                }
                if (payload.kind === 'text') {
                    const text = payload.text.trim();
                    const subject = (payload.subject || '').trim();
                    const title = subject && !text.startsWith(subject) ? subject.slice(0, SUBJECT_MAX) : undefined;
                    const note = await createNote({ title, content: text });
                    haptics.success();
                    (navigationRef.navigate as any)('NoteEdit', { noteId: note.id });
                } else if (payload.kind === 'audio' && audioPath) {
                    const duration = await readAudioDuration(audioPath);
                    if (duration) void recordIntake({ sourceUri: audioPath, duration });
                    // A short file lets go now: no service, no notification for it.
                    settleSharedAudioKeepAlive(audioPath, duration);
                    navigationRef.dispatch(StackActions.push('NoteEdit', {
                        initialRecording: { uri: audioPath, duration, mimeType: payload.mimeType || 'audio/m4a' },
                        initialTranscribe: true,
                        initialDictateOnly: true,
                    }));
                }
            } catch (error) {
                releaseSharedAudioKeepAlive(heldPath);
                // Still written down: the next start imports it.
                if (audioPath) releaseIntake(audioPath);
                console.warn('[ShareIntake] Could not import shared content', error);
            } finally {
                busyRef.current = false;
            }
        };

        void consume();
        const emitter = new NativeEventEmitter(NativeModules.VaultoShareIntent);
        const subscription = emitter.addListener('VaultoShareReceived', () => { void consume(); });
        return () => subscription.remove();
    }, [createNote]);
};
