import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

/**
 * Recordings the microphone heard (almost) only silence in, kept anyway by
 * the user. Only the phone that recorded knows (from the live level meter),
 * so this is a local list of file names, not note data: the note shows "No
 * speech in this recording" and a flat waveform instead of a page that looks
 * as if text were still coming.
 */
const KEY = 'vaulto_silent_recordings_v1';
/** Old entries fall off; a deleted recording's name is never reused. */
const MAX_ENTRIES = 200;

const fileName = (path: string | null | undefined): string => (path || '').split('/').pop() || '';

// In-memory copy for the notes list: every card asks, and AsyncStorage is read once.
let cachedNames: Set<string> | null = null;
let loading: Promise<Set<string>> | null = null;
const listeners = new Set<() => void>();
const publish = (names: string[]) => {
    cachedNames = new Set(names);
    listeners.forEach((listener) => listener());
};

const read = async (): Promise<string[]> => {
    try {
        const raw = await AsyncStorage.getItem(KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        const names = Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
        cachedNames = new Set(names);
        return names;
    } catch {
        return [];
    }
};

const loadOnce = (): Promise<Set<string>> => {
    if (cachedNames) return Promise.resolve(cachedNames);
    if (!loading) loading = read().then((names) => new Set(names));
    return loading;
};

/** True once known that the recording at `path` holds only silence (the list card draws a flat line). */
export const useIsRecordingSilent = (path: string | null | undefined): boolean => {
    const name = fileName(path);
    const [silent, setSilent] = useState(() => !!name && !!cachedNames?.has(name));
    useEffect(() => {
        if (!name) {
            setSilent(false);
            return undefined;
        }
        let active = true;
        const update = () => {
            if (active) setSilent(!!cachedNames?.has(name));
        };
        listeners.add(update);
        void loadOnce().then(update);
        return () => {
            active = false;
            listeners.delete(update);
        };
    }, [name]);
    return silent;
};

export const markRecordingSilent = async (path: string): Promise<void> => {
    const name = fileName(path);
    if (!name) return;
    const names = await read();
    if (names.includes(name)) return;
    try {
        const next = [...names, name].slice(-MAX_ENTRIES);
        await AsyncStorage.setItem(KEY, JSON.stringify(next));
        publish(next);
    } catch {
        // Only an explanation is lost; the recording itself is saved.
    }
};

export const forgetSilentRecording = async (path: string): Promise<void> => {
    const name = fileName(path);
    const names = await read();
    if (!names.includes(name)) return;
    try {
        const next = names.filter((item) => item !== name);
        await AsyncStorage.setItem(KEY, JSON.stringify(next));
        publish(next);
    } catch {
        // Harmless: the name is not reused.
    }
};

/** Which of `paths` were kept although nothing was heard. */
export const silentRecordingPaths = async (paths: string[]): Promise<Set<string>> => {
    if (paths.length === 0) return new Set();
    const names = new Set(await read());
    return new Set(paths.filter((path) => names.has(fileName(path))));
};
