import AsyncStorage from '@react-native-async-storage/async-storage';
import { HEARD_HISTORY_SIZE, rememberHeard } from '../utils/speechLanguage';

/** Languages Whisper confirmed the person speaks, most recent last (on this phone only). */
const KEY = 'vaulto_heard_languages_v1';

export const getHeardLanguages = async (): Promise<string[]> => {
    try {
        const parsed = JSON.parse((await AsyncStorage.getItem(KEY)) || '[]');
        return Array.isArray(parsed)
            ? parsed.filter((item): item is string => typeof item === 'string').slice(-HEARD_HISTORY_SIZE)
            : [];
    } catch {
        return [];
    }
};

export const addHeardLanguage = async (language: string): Promise<void> => {
    try {
        await AsyncStorage.setItem(KEY, JSON.stringify(rememberHeard(await getHeardLanguages(), language)));
    } catch {
        // Only a hint for next time.
    }
};
