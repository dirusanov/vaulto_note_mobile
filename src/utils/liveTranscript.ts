/**
 * Pure logic behind the live transcript shown while recording.
 *
 * The system recognizers report text in two shapes:
 * - Android: each utterance arrives as interim results, then once as final;
 *   the next utterance starts from empty.
 * - iOS: the transcript of the whole session grows with every interim result,
 *   but on iOS 18+ it may silently start over after a pause, without a final.
 * A session also ends on its own (time limits, pause button, errors) and a new
 * one is started; its text is added after what was already heard.
 */

export interface LiveTranscriptState {
    /** Text that will not change any more. */
    committed: string;
    /** The words still being recognised (shown dimmed). */
    interim: string;
}

export const EMPTY_LIVE_TRANSCRIPT: LiveTranscriptState = { committed: '', interim: '' };

const normalizeSpaces = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Joins two pieces of text with one space, unless one of them is empty. */
export const joinTranscript = (left: string, right: string): string => {
    const a = normalizeSpaces(left);
    const b = normalizeSpaces(right);
    if (!a) return b;
    if (!b) return a;
    return `${a} ${b}`;
};

/**
 * The new interim text is a restart rather than a revision of the previous one:
 * the recognizer dropped what it had (iOS 18 after a pause) and began again.
 * A revision keeps the beginning; a restart is much shorter and starts differently.
 */
const isRestart = (previous: string, next: string): boolean => {
    const prev = normalizeSpaces(previous).toLowerCase();
    const curr = normalizeSpaces(next).toLowerCase();
    if (!prev || !curr) return false;
    if (curr.length >= prev.length * 0.5) return false;
    const prefixLength = Math.min(8, prev.length, curr.length);
    return prev.slice(0, prefixLength) !== curr.slice(0, prefixLength);
};

/** Applies one recognition result. */
export const applyLiveResult = (
    state: LiveTranscriptState,
    transcript: string,
    isFinal: boolean,
): LiveTranscriptState => {
    const text = normalizeSpaces(transcript);
    if (isFinal) {
        return { committed: joinTranscript(state.committed, text || state.interim), interim: '' };
    }
    if (isRestart(state.interim, text)) {
        return { committed: joinTranscript(state.committed, state.interim), interim: text };
    }
    return { committed: state.committed, interim: text };
};

/**
 * The recognition session ended (stopped, paused, timed out). Whatever was
 * still interim is kept: a recognizer that ends without a final result would
 * otherwise drop the last words.
 */
export const endLiveSession = (state: LiveTranscriptState): LiveTranscriptState => ({
    committed: joinTranscript(state.committed, state.interim),
    interim: '',
});

export const liveTranscriptText = (state: LiveTranscriptState): string =>
    joinTranscript(state.committed, state.interim);

/** Common region for a bare language code, used when the device offers nothing better. */
const DEFAULT_REGIONS: Record<string, string[]> = {
    ar: ['ar-SA'], de: ['de-DE'], en: ['en-US'], es: ['es-ES'], fr: ['fr-FR'], hi: ['hi-IN'],
    it: ['it-IT'], ja: ['ja-JP'], ko: ['ko-KR'], nl: ['nl-NL'], pl: ['pl-PL'], pt: ['pt-BR'],
    ru: ['ru-RU'], tr: ['tr-TR'], uk: ['uk-UA'],
    // Simplified Chinese: iOS names it zh-CN, Android cmn-Hans-CN.
    zh: ['zh-CN', 'zh-Hans-CN'],
};

/** Codes that name the same language differently (Android uses cmn for Mandarin). */
const LANGUAGE_ALIASES: Record<string, string> = { cmn: 'zh', iw: 'he', in: 'id', ji: 'yi' };

const languageOf = (tag: string): string => {
    const code = tag.split(/[-_]/)[0]?.toLowerCase() ?? '';
    return LANGUAGE_ALIASES[code] ?? code;
};
/** Comparable form: '-' separators, lower case, the language code de-aliased. */
const canonical = (tag: string): string => {
    const parts = tag.replace(/_/g, '-').toLowerCase().split('-');
    parts[0] = LANGUAGE_ALIASES[parts[0]] ?? parts[0];
    return parts.join('-');
};

/**
 * Picks the recognizer locale for the app's transcription language.
 *
 * @param language the app setting: 'auto' or a language code ('ru', 'en', 'pt-BR').
 * @param deviceLocales the phone's languages, most preferred first ('ru-RU').
 * @param supported locales the recognizer offers; empty when unknown.
 * @returns a BCP-47 tag, or null when the recognizer cannot do this language.
 */
export const pickRecognizerLocale = (
    language: string,
    deviceLocales: string[],
    supported: string[],
): string | null => {
    const wanted = !language || language === 'auto' ? deviceLocales[0] ?? 'en-US' : language;
    const wantedLanguage = languageOf(wanted);
    if (!wantedLanguage) return null;

    // Candidates in order of preference: the exact tag, the phone's own region
    // for that language, then the usual region.
    const candidates: string[] = [];
    if (wanted.includes('-') || wanted.includes('_')) candidates.push(wanted);
    for (const device of deviceLocales) {
        if (languageOf(device) === wantedLanguage) candidates.push(device);
    }
    candidates.push(...(DEFAULT_REGIONS[wantedLanguage] ?? []));

    if (supported.length === 0) {
        return (candidates[0] ?? wanted).replace(/_/g, '-');
    }

    const byCanonical = new Map(supported.map((tag) => [canonical(tag), tag]));
    for (const candidate of candidates) {
        const match = byCanonical.get(canonical(candidate));
        if (match) return match.replace(/_/g, '-');
    }
    const sameLanguage = supported.find((tag) => languageOf(tag) === wantedLanguage);
    return sameLanguage ? sameLanguage.replace(/_/g, '-') : null;
};

/**
 * The end of the transcript, at most `maxChars` long, cut at a word boundary
 * and marked with an ellipsis. The interim words are always kept whole.
 */
export const liveTranscriptTail = (state: LiveTranscriptState, maxChars: number): LiveTranscriptState => {
    if (state.interim.length > maxChars) {
        // iOS 17 reports a whole session as one growing interim result.
        return { committed: '', interim: cutToWord(state.interim, maxChars) };
    }
    const room = maxChars - state.interim.length;
    if (state.committed.length <= room) return state;
    if (room <= 1) return { committed: '', interim: state.interim };
    return { committed: cutToWord(state.committed, room - 1), interim: state.interim };
};

/** The last `room` characters, starting at a word, with a leading ellipsis. */
const cutToWord = (text: string, room: number): string => {
    const cut = text.slice(text.length - room);
    const space = cut.indexOf(' ');
    const fromWord = space >= 0 && space < cut.length - 1 ? cut.slice(space + 1) : cut;
    return `…${fromWord}`;
};
