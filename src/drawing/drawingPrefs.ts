import AsyncStorage from '@react-native-async-storage/async-storage';

// The drawing tools a person last used (pens, colours, sizes, paper, eraser),
// kept on the device so a new drawing starts with them, like a pen case that
// stays packed between sessions. Only preferences: no drawing content.
const PREFS_KEY = 'vaulto_drawing_prefs_v1';

export type StoredDrawingPrefs = Record<string, unknown>;

export const loadDrawingPrefs = async (): Promise<StoredDrawingPrefs | null> => {
    try {
        const raw = await AsyncStorage.getItem(PREFS_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
};

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Saves shortly after the last change, so a run of taps is one write. */
export const saveDrawingPrefs = (prefs: StoredDrawingPrefs): void => {
    if (saveTimer) {
        clearTimeout(saveTimer);
    }
    saveTimer = setTimeout(() => {
        saveTimer = null;
        AsyncStorage.setItem(PREFS_KEY, JSON.stringify(prefs)).catch(() => {});
    }, 400);
};

const AI_HINT_SEEN_KEY = 'vaulto_drawing_ai_hint_seen_v1';
const STYLUS_SEEN_KEY = 'vaulto_drawing_stylus_seen_v1';

/** One-time "circle it with the lasso and tap ✨" hint on the first drawing. */
export const getInkAiHintSeen = async (): Promise<boolean> => {
    try {
        return (await AsyncStorage.getItem(AI_HINT_SEEN_KEY)) === '1';
    } catch {
        return true;
    }
};

export const setInkAiHintSeen = async (): Promise<void> => {
    try {
        await AsyncStorage.setItem(AI_HINT_SEEN_KEY, '1');
    } catch {
        // The hint may simply show once more.
    }
};

/**
 * A pen has touched a drawing on this device at least once: the notes list
 * then offers a handwritten note next to the other ways to start one.
 */
export const getStylusSeenEver = async (): Promise<boolean> => {
    try {
        return (await AsyncStorage.getItem(STYLUS_SEEN_KEY)) === '1';
    } catch {
        return false;
    }
};

export const markStylusSeenEver = (): void => {
    AsyncStorage.setItem(STYLUS_SEEN_KEY, '1').catch(() => {});
};
