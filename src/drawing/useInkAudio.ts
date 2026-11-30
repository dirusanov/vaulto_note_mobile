import { useCallback, useEffect, useRef, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { AudioRecording, AudioService, MAX_MEETING_DURATION_MS, MEETING_SEGMENT_MS } from '../services/AudioService';
import { Sound } from '../services/audioPlayback';

// Recording while drawing, and playing it back, for the drawing editor.
// A drawing session can be a whole lecture, so it records like a meeting:
// long, mono, in parts of a few minutes that are joined at the end (each
// part can be transcribed on its own).

export type InkRecorderState = 'idle' | 'starting' | 'recording' | 'stopping';

export const useInkRecorder = () => {
    const [state, setState] = useState<InkRecorderState>('idle');
    const [elapsedMs, setElapsedMs] = useState(0);
    const stateRef = useRef<InkRecorderState>('idle');
    const segments = useRef<string[]>([]);
    const segmentStart = useRef(0);
    const rolling = useRef(false);
    const set = (next: InkRecorderState) => {
        stateRef.current = next;
        setState(next);
    };

    /** Where the recording is now (ms, pauses excluded), or null when not recording. */
    const positionMs = useCallback((): number | null => (stateRef.current === 'recording' ? AudioService.getRecordedMs() : null), []);

    const start = useCallback(async (): Promise<boolean> => {
        if (stateRef.current !== 'idle') return false;
        set('starting');
        try {
            if (!(await AudioService.requestPermissions())) {
                set('idle');
                return false;
            }
            segments.current = [];
            segmentStart.current = 0;
            await AudioService.startRecording(undefined, 'meeting', { permissionGranted: true });
            setElapsedMs(0);
            set('recording');
            return true;
        } catch (error) {
            console.warn('[InkRecorder] Could not start recording', error);
            set('idle');
            return false;
        }
    }, []);

    /** Stops and hands back the whole recording (parts joined), or null if nothing was recorded. */
    const stop = useCallback(async (): Promise<AudioRecording | null> => {
        if (stateRef.current !== 'recording') return null;
        set('stopping');
        try {
            const shownMs = AudioService.getRecordedMs();
            const last = await AudioService.stopRecording();
            const parts = [...segments.current, ...(last?.uri ? [last.uri] : [])];
            segments.current = [];
            if (!parts.length) return null;
            let uri = parts[0];
            try {
                uri = parts.length > 1 ? await AudioService.concatSegments(parts) : parts[0];
            } catch (error) {
                console.warn('[InkRecorder] Could not join the parts', error);
            }
            const duration = last?.duration || Math.round(shownMs / 100) / 10;
            return { uri, duration, mimeType: 'audio/m4a', meeting: true, segments: parts };
        } catch (error) {
            console.warn('[InkRecorder] Could not stop recording', error);
            return null;
        } finally {
            set('idle');
        }
    }, []);

    /** Drops the recording in progress and its finished parts. */
    const cancel = useCallback(async () => {
        if (stateRef.current === 'idle') return;
        const parts = segments.current;
        segments.current = [];
        await AudioService.cancelRecording().catch(() => undefined);
        for (const uri of parts) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
        set('idle');
    }, []);

    // The clock, a new part every few minutes, and the hard limit.
    useEffect(() => {
        if (state !== 'recording') return;
        const timer = setInterval(() => {
            const ms = AudioService.getRecordedMs();
            setElapsedMs(ms);
            if (ms >= MAX_MEETING_DURATION_MS) {
                void stopRef.current();
                return;
            }
            if (rolling.current || ms - segmentStart.current < MEETING_SEGMENT_MS) return;
            rolling.current = true;
            AudioService.rollSegment().then(({ uri, restarted }) => {
                if (uri) segments.current.push(uri);
                segmentStart.current = ms;
                if (!restarted) void stopRef.current();
            }).catch((error) => console.warn('[InkRecorder] Could not start the next part', error))
                .finally(() => { rolling.current = false; });
        }, 500);
        return () => clearInterval(timer);
    }, [state]);
    const stopRef = useRef(stop);
    stopRef.current = stop;

    // Leaving the editor mid-recording must not leave the microphone on.
    useEffect(() => () => {
        if (stateRef.current !== 'idle') void AudioService.cancelRecording();
    }, []);

    return { state, elapsedMs, positionMs, start, stop, cancel };
};

export type InkPlayback = { rec: number; positionMs: number; durationMs: number; playing: boolean; loading: boolean };

/** Plays the drawing's recordings (encrypted files, decrypted to a temp copy while open). */
export const useInkPlayer = () => {
    const [playback, setPlayback] = useState<InkPlayback | null>(null);
    const current = useRef<{ rec: number; path: string; sound: Sound | null; temp: string | null } | null>(null);
    const token = useRef(0);

    const release = useCallback(async () => {
        token.current += 1;
        const was = current.current;
        current.current = null;
        if (was?.sound) await was.sound.unloadAsync().catch(() => undefined);
        if (was?.temp) await FileSystem.deleteAsync(was.temp, { idempotent: true }).catch(() => undefined);
    }, []);

    /**
     * Plays recording `rec` (file `path`) from `fromMs`, loading it first if
     * needed. False when it cannot be played (e.g. the file is on another device).
     */
    const playAt = useCallback(async (rec: number, path: string, fromMs: number): Promise<boolean> => {
        const loaded = current.current;
        if (loaded && loaded.rec === rec && loaded.path === path && loaded.sound) {
            await loaded.sound.setPositionAsync(fromMs).catch(() => undefined);
            await loaded.sound.playAsync().catch(() => undefined);
            return true;
        }
        await release();
        const mine = token.current;
        current.current = { rec, path, sound: null, temp: null };
        setPlayback({ rec, positionMs: fromMs, durationMs: 0, playing: false, loading: true });
        try {
            const uri = await AudioService.readAudioFile(path, 'inkplay');
            if (mine !== token.current) {
                if (uri !== path) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
                return true;
            }
            current.current = { rec, path, sound: null, temp: uri !== path ? uri : null };
            const { sound, status } = await Sound.createAsync({ uri }, { progressUpdateIntervalMillis: 200 }, (s) => {
                if (mine !== token.current || !s.isLoaded) return;
                setPlayback((prev) => prev && ({
                    ...prev,
                    positionMs: s.didJustFinish ? s.durationMillis ?? s.positionMillis : s.positionMillis,
                    durationMs: s.durationMillis ?? prev.durationMs,
                    playing: s.isPlaying && !s.didJustFinish,
                }));
            });
            if (mine !== token.current) {
                await sound.unloadAsync().catch(() => undefined);
                return true;
            }
            current.current = { rec, path, sound, temp: uri !== path ? uri : null };
            setPlayback({ rec, positionMs: fromMs, durationMs: status.durationMillis ?? 0, playing: true, loading: false });
            await sound.setPositionAsync(fromMs);
            await sound.playAsync();
            return true;
        } catch (error) {
            console.warn('[InkPlayer] Could not play the recording', error);
            if (mine === token.current) setPlayback(null);
            return false;
        }
    }, [release]);

    const toggle = useCallback(async () => {
        const sound = current.current?.sound;
        if (!sound) return;
        const status = await sound.getStatusAsync();
        if (status.isPlaying) await sound.pauseAsync();
        else {
            if (status.durationMillis && status.positionMillis >= status.durationMillis - 50) await sound.setPositionAsync(0);
            await sound.playAsync();
        }
    }, []);

    const close = useCallback(async () => {
        await release();
        setPlayback(null);
    }, [release]);

    useEffect(() => () => {
        void release();
    }, [release]);

    return { playback, playAt, toggle, close };
};
