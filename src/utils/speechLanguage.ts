/**
 * Which language the phone's live recognizer should listen in, and when its
 * words can be trusted as the request without waiting for Whisper.
 *
 * The phone's recognizer needs the language up front; Whisper finds it by ear.
 * So the app remembers what Whisper confirmed the person actually speaks:
 * live text starts in that language, and once the same language was confirmed
 * a few times in a row, the live words are sent at once. Someone who switches
 * between languages keeps getting Whisper's text, which is never in the wrong
 * language. On Android 14+ the recognizer itself detects and switches the
 * language, and its confident detection is trusted too.
 */

/** Confirmed languages remembered, most recent last. */
export const HEARD_HISTORY_SIZE = 5;
/** This many confirmations in a row of the same language make the live words trusted. */
export const TRUSTED_STREAK = 3;
/** Android's "confident" level (0.8) or above. */
const CONFIDENT_DETECTION = 0.8;
/** Share of the words live text and Whisper must agree on to call it the same speech. */
const SAME_SPEECH = 0.6;
/** Stands for "Whisper heard something else, language unknown": breaks the streak. */
export const OTHER_LANGUAGE = '?';

// Whisper names languages in English when it does not give the code.
const WHISPER_NAMES: Record<string, string> = {
    english: 'en', russian: 'ru', ukrainian: 'uk', german: 'de', french: 'fr', spanish: 'es',
    portuguese: 'pt', italian: 'it', japanese: 'ja', chinese: 'zh', arabic: 'ar', hindi: 'hi',
    korean: 'ko', turkish: 'tr', polish: 'pl', dutch: 'nl', hebrew: 'he', belarusian: 'be',
    kazakh: 'kk', georgian: 'ka', armenian: 'hy', uzbek: 'uz', serbian: 'sr', czech: 'cs',
};
const ALIASES: Record<string, string> = { cmn: 'zh', iw: 'he', in: 'id', nb: 'no', nn: 'no', fil: 'tl' };

/** A language as a bare lower-case code: 'ru-RU', 'ru_RU', 'Russian' and 'ru' are all 'ru'. */
export const languageCode = (value: string | null | undefined): string => {
    const raw = (value || '').trim().toLowerCase();
    if (!raw) return '';
    if (WHISPER_NAMES[raw]) return WHISPER_NAMES[raw];
    const base = raw.split(/[-_]/)[0];
    return ALIASES[base] ?? base;
};

/** The person's candidate languages: the phone's languages, in order, without duplicates. */
export const speakerLanguages = (phoneLocales: string[]): string[] => {
    const out: string[] = [];
    for (const tag of phoneLocales) {
        const code = languageCode(tag);
        if (code && !out.includes(code)) out.push(code);
    }
    return out;
};

export const rememberHeard = (history: string[], language: string): string[] =>
    [...history, languageCode(language) || OTHER_LANGUAGE].slice(-HEARD_HISTORY_SIZE);

/**
 * The language the live recognizer starts in: the one chosen in settings,
 * else the one last confirmed by ear, else the phone's first language.
 */
export const pickLiveLanguage = (setting: string, phoneLocales: string[], history: string[]): string => {
    if (setting && setting !== 'auto') return setting;
    for (let i = history.length - 1; i >= 0; i--) {
        if (history[i] !== OTHER_LANGUAGE) return history[i];
    }
    return speakerLanguages(phoneLocales)[0] ?? 'auto';
};

export type LiveTrustInput = {
    /** The app setting: 'auto' or a language the person chose. */
    setting: string;
    /** The language the live text was recognized in (a code). */
    liveLanguage: string;
    history: string[];
    /** What the recognizer itself detected (Android 14+), if anything. */
    detected?: { language: string; confidence: number } | null;
};

/** Whether the live words are in the right language and can be sent as they are. */
export const canTrustLiveText = ({ setting, liveLanguage, history, detected }: LiveTrustInput): boolean => {
    const live = languageCode(liveLanguage);
    if (!live || live === 'auto') return false;
    // The person told the app which language they speak.
    if (setting && setting !== 'auto') return true;
    // The recognizer heard it and is sure (it already switched to that language).
    if (detected && detected.confidence >= CONFIDENT_DETECTION && languageCode(detected.language) === live) return true;
    // Whisper confirmed this language the last few times in a row.
    if (history.length < TRUSTED_STREAK) return false;
    return history.slice(-TRUSTED_STREAK).every((code) => code === live);
};

const words = (text: string): string[] => text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** Share of words two transcripts of the same speech agree on, 0…1. */
export const speechOverlap = (a: string, b: string): number => {
    const left = words(a);
    const right = words(b);
    if (!left.length || !right.length) return 0;
    const pool = new Map<string, number>();
    for (const word of right) pool.set(word, (pool.get(word) ?? 0) + 1);
    let same = 0;
    for (const word of left) {
        const count = pool.get(word) ?? 0;
        if (count > 0) {
            same++;
            pool.set(word, count - 1);
        }
    }
    return same / Math.max(left.length, right.length);
};

/**
 * What Whisper's pass says about the language actually spoken. If its words
 * match the live words, the live language was right; else Whisper's own
 * language (when it reports one); else unknown.
 */
export const confirmedLanguage = (options: {
    liveText: string;
    liveLanguage: string;
    whisperText: string;
    whisperLanguage?: string | null;
}): string => {
    const reported = languageCode(options.whisperLanguage);
    if (options.liveText && speechOverlap(options.liveText, options.whisperText) >= SAME_SPEECH) {
        return languageCode(options.liveLanguage) || reported || OTHER_LANGUAGE;
    }
    return reported || OTHER_LANGUAGE;
};
