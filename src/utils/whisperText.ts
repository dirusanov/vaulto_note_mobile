/**
 * Whisper was trained on subtitled video, so on silence or noise it tends to
 * "hear" the credits and sign-offs of those subtitles. These lines are dropped
 * from transcripts (on-device and cloud); real speech that only contains them is rare.
 */
const HALLUCINATION_PATTERNS: RegExp[] = [
    /продолжение следует\.*/gi,
    /субтитр\S*\s+(?:сделал|создавал|делал|подготовил)\S*\s+\S+/gi,
    /редактор субтитров[^.!?]*[.!?]?/gi,
    /корректор\s+[А-ЯЁA-Z]\.\s*\S+/g,
    /спасибо за (?:просмотр|внимание)[.!]*/gi,
    /подписывайтесь на (?:канал|наш канал)[^.!?]*[.!?]?/gi,
    /thanks? (?:you )?for watching[.!]*/gi,
    /subtitles? by [^.!?]*[.!?]?/gi,
    /(?:please )?subscribe to (?:my|our|the) channel[.!]*/gi,
    /\[(?:music|музыка|silence|тишина|blank_audio)\]/gi,
    // Sound captions Whisper adds on non-speech: "[Birds chirping]", "[Смех]", "(звук двигателя)".
    /^\s*[[(][^\])\n]{1,40}[\])]\s*$/gm,
    /\((?:music|музыка)\)/gi,
];

/** A phrase of 2+ words said 3+ times in a row, or one word 4+ times. */
const MIN_PHRASE_REPEATS = 3;
const MIN_WORD_REPEATS = 4;
const MAX_PHRASE_WORDS = 12;

const wordKey = (token: string) => token.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}']/gu, '');

/**
 * Whisper sometimes gets stuck in a decoding loop and writes the same phrase
 * over and over ("и потом мы пошли. и потом мы пошли. и потом мы пошли. ...")
 * until the window ends. People do repeat themselves, but not a whole phrase
 * three times running, so such a run keeps only its first copy.
 */
export const collapseRepeatedPhrases = (text: string): string => {
    const tokens = (text || '').split(/\s+/).filter(Boolean);
    if (tokens.length < MIN_WORD_REPEATS) return text || '';
    const keys = tokens.map(wordKey);
    const out: string[] = [];
    let collapsed = false;
    let i = 0;
    while (i < tokens.length) {
        let skipped = false;
        // Shortest unit first: "и и и и" is one word four times, not "и и" twice.
        for (let size = 1; size <= Math.min(MAX_PHRASE_WORDS, Math.floor((tokens.length - i) / 2)); size++) {
            const unit = keys.slice(i, i + size);
            if (unit.some((key) => !key)) continue;
            let repeats = 1;
            while (i + (repeats + 1) * size <= tokens.length
                && unit.every((key, k) => keys[i + repeats * size + k] === key)) {
                repeats++;
            }
            if (repeats >= (size === 1 ? MIN_WORD_REPEATS : MIN_PHRASE_REPEATS)) {
                out.push(...tokens.slice(i, i + size));
                i += repeats * size;
                skipped = collapsed = true;
                break;
            }
        }
        if (!skipped) {
            out.push(tokens[i]);
            i++;
        }
    }
    // Untouched text keeps its own spacing and line breaks.
    return collapsed ? out.join(' ') : text;
};

export const stripWhisperHallucinations = (text: string): string => {
    let result = text || '';
    for (const pattern of HALLUCINATION_PATTERNS) {
        result = result.replace(pattern, ' ');
    }
    result = collapseRepeatedPhrases(result);
    return result.replace(/\s{2,}/g, ' ').replace(/\s+([.,!?])/g, '$1').trim();
};

// Device locale codes that Whisper names differently.
const WHISPER_LANGUAGE_ALIASES: Record<string, string> = { nb: 'no', nn: 'no', iw: 'he', fil: 'tl' };

/** Whisper language codes for the user's device languages, in order, without duplicates. */
export const toWhisperLanguages = (codes: (string | null | undefined)[]): string[] => {
    const out: string[] = [];
    for (const code of codes) {
        const base = (code || '').toLowerCase().split(/[-_]/)[0];
        const whisper = WHISPER_LANGUAGE_ALIASES[base] || base;
        if (whisper && !out.includes(whisper)) out.push(whisper);
    }
    return out;
};

/**
 * With "auto", Whisper guesses the language from the first seconds. Small models
 * guess wrong on short or mixed phrases (Russian with English product names came
 * out as Ukrainian: "з клієнтом"). When the guess is none of the user's languages
 * or English, the clip is worth one more pass in their main language. Forcing a
 * language up front is worse: English speech decoded as Russian turns to mush.
 * Returns the language for that second pass, or null to keep the result.
 */
export const pickRetryLanguage = (detected: string | null | undefined, userLanguages: string[]): string | null => {
    if (!detected || !userLanguages.length) return null;
    const expected = new Set([...userLanguages, 'en']);
    if (expected.has(detected)) return null;
    return userLanguages.find((code) => code !== 'en') ?? null;
};
