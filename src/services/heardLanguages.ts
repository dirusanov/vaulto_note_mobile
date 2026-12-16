import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { HEARD_HISTORY_SIZE, heardLanguageOf, knownLanguages, misheardLanguage, rememberHeard } from '../utils/speechLanguage';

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

/** The phone's languages as tags ('ru-RU'), most preferred first. */
export const phoneLocaleTags = (): string[] => {
    try {
        return getLocales().map((locale) => locale.languageTag).filter(Boolean);
    } catch {
        return [];
    }
};

/**
 * A transcript is done: remember which language was spoken, so the next live
 * text starts in it instead of the phone's language. Text too short or mixed
 * to tell teaches nothing.
 */
export const noteHeardSpeech = async (text: string, reportedLanguage?: string | null): Promise<void> => {
    if (!text.trim()) return;
    const history = await getHeardLanguages();
    // A mishearing (Russian written out as Czech) teaches nothing.
    if (misheardLanguage(text, knownLanguages(phoneLocaleTags(), history))) return;
    const language = heardLanguageOf(text, reportedLanguage, [...phoneLocaleTags(), ...history]);
    if (language) await addHeardLanguage(language);
};
