/**
 * On-device retrieval for "Ask your notes". Notes are end-to-end encrypted, so the
 * server cannot index them; ranking happens here and only the few best matches are
 * sent to the model as context. Deliberately dependency-free and language-agnostic:
 * a crude prefix stem copes with Russian/European inflection well enough.
 */

export interface SearchableNote {
    id: string;
    title: string;
    text: string;
    updatedAt?: string;
}

export interface RankedNote {
    id: string;
    score: number;
}

export interface NoteSource {
    index: number;
    id: string;
    title: string;
    excerpt: string;
}

// Letters and digits of the scripts the app ships in (no \p{…}: Hermes support is not assumed).
const WORD_REGEX = /[0-9A-Za-zÀ-ɏͰ-ϿЀ-ӿ֐-׿؀-ۿऀ-ॿ぀-ヿ㐀-䶿一-鿿가-힯]+/g;

const STOPWORDS = new Set([
    'the', 'and', 'for', 'what', 'when', 'where', 'who', 'how', 'did', 'does', 'was', 'were', 'are', 'about',
    'with', 'from', 'that', 'this', 'have', 'has', 'had', 'you', 'your', 'my', 'me', 'can', 'will', 'which', 'any', 'all',
    'что', 'как', 'где', 'когда', 'кто', 'это', 'для', 'про', 'или', 'мне', 'меня', 'мой', 'мои', 'моих', 'был', 'была',
    'были', 'есть', 'все', 'всё', 'какие', 'какой', 'какая', 'там', 'уже', 'еще', 'ещё', 'надо', 'нужно', 'мы', 'вы',
]);

const STEM_LENGTH = 5;

const stem = (word: string): string => (word.length > STEM_LENGTH + 1 ? word.slice(0, STEM_LENGTH) : word);

export const tokenize = (text: string): string[] =>
    ((text || '').toLowerCase().replace(/ё/g, 'е').match(WORD_REGEX) || []);

export const queryTerms = (question: string): string[] => {
    const terms = tokenize(question)
        .filter((word) => word.length >= 3 || /\d/.test(word))
        .filter((word) => !STOPWORDS.has(word))
        .map(stem);
    return Array.from(new Set(terms));
};

const countStemHits = (tokens: string[], term: string): number => {
    let hits = 0;
    for (const token of tokens) {
        if (token.startsWith(term)) hits += 1;
    }
    return hits;
};

/**
 * Notes ordered by relevance to the question, then the most recent others up to
 * `limit`, so broad questions ("what did I do this week?") still get context.
 */
export const rankNotesForQuestion = (notes: SearchableNote[], question: string, limit = 6): RankedNote[] => {
    const terms = queryTerms(question);
    const byRecency = [...notes].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    if (terms.length === 0) {
        return byRecency.slice(0, limit).map((note) => ({ id: note.id, score: 0 }));
    }
    const scored = notes.map((note) => {
        const titleTokens = tokenize(note.title);
        const bodyTokens = tokenize(note.text);
        let score = 0;
        let matchedTerms = 0;
        for (const term of terms) {
            const titleHits = countStemHits(titleTokens, term);
            const bodyHits = Math.min(countStemHits(bodyTokens, term), 5);
            if (titleHits + bodyHits > 0) matchedTerms += 1;
            score += titleHits * 3 + bodyHits;
        }
        // Covering more of the question matters more than repeating one word.
        score *= 1 + matchedTerms / terms.length;
        return { id: note.id, score };
    });
    const matched = scored.filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score);
    // Word matching misses notes that answer without sharing a word (a grocery list
    // for "what should I buy?"), so free slots go to the most recent other notes.
    const matchedIds = new Set(matched.map((entry) => entry.id));
    const fill = byRecency
        .filter((note) => !matchedIds.has(note.id))
        .map((note) => ({ id: note.id, score: 0 }));
    return [...matched, ...fill].slice(0, limit);
};

/** The part of a note around its first match, so long notes still contribute the relevant bit. */
export const excerptForQuestion = (text: string, question: string, maxChars = 1500): string => {
    const clean = (text || '').replace(/\s+\n/g, '\n').trim();
    if (clean.length <= maxChars) return clean;
    const lower = clean.toLowerCase().replace(/ё/g, 'е');
    let first = -1;
    for (const term of queryTerms(question)) {
        const at = lower.indexOf(term);
        if (at >= 0 && (first < 0 || at < first)) first = at;
    }
    const start = first < 0 ? 0 : Math.max(0, first - Math.floor(maxChars / 4));
    const slice = clean.slice(start, start + maxChars);
    return `${start > 0 ? '… ' : ''}${slice}${start + maxChars < clean.length ? ' …' : ''}`;
};

/** Numbered sources within a total character budget (the model's context). */
export const buildNoteSources = (
    notes: SearchableNote[],
    question: string,
    { limit = 6, perNoteChars = 1500, totalChars = 7000 }: { limit?: number; perNoteChars?: number; totalChars?: number } = {},
): NoteSource[] => {
    const byId = new Map(notes.map((note) => [note.id, note]));
    const sources: NoteSource[] = [];
    let used = 0;
    for (const ranked of rankNotesForQuestion(notes, question, limit)) {
        const note = byId.get(ranked.id);
        if (!note) continue;
        const budget = Math.min(perNoteChars, totalChars - used);
        if (budget < 200) break;
        const excerpt = excerptForQuestion(note.text, question, budget);
        if (!excerpt) continue;
        sources.push({ index: sources.length + 1, id: note.id, title: note.title, excerpt });
        used += excerpt.length;
    }
    return sources;
};

export const formatSourcesForModel = (sources: NoteSource[]): string =>
    sources.map((source) => `[${source.index}] ${source.title || 'Untitled'}\n${source.excerpt}`).join('\n\n---\n\n');

const SUPERSCRIPT_DIGITS = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
const toSuperscript = (value: number): string =>
    String(value).split('').map((digit) => SUPERSCRIPT_DIGITS[Number(digit)] ?? digit).join('');

// "[1]", "[1, 2]", "[1-3]", "[^1]", "[Note 2]", "【1】" - but not a Markdown link "[1](…)".
const CITATION_REGEX = /[ \t]*[\[【［]\s*(?:\^|(?:note|source|excerpt|заметка|источник)\s*)?(\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*)\s*[\]】］](?!\()/gi;
// What a line left with only citation numbers may still hold: a "Sources:" label.
const CITATION_LABEL_ONLY = /^[ \t]*(?:[-*>][ \t]+)?(?:\*{0,2}(?:sources?|notes?|refs?|references?|источники?|заметки|fuentes?|quellen?|fontes?)\*{0,2}[ \t]*:?)?[ \t]*$/i;
const SUPERSCRIPT_RUN = /[⁰¹²³⁴⁵⁶⁷⁸⁹,.;\s]+/g;

const citedNumbers = (group: string): number[] => {
    const numbers: number[] = [];
    for (const part of group.split(/\s*[,;]\s*/)) {
        const range = part.match(/^(\d+)\s*[–-]\s*(\d+)$/);
        if (range) {
            const from = Number(range[1]);
            const to = Number(range[2]);
            for (let n = from; n <= to && n - from < 20; n += 1) numbers.push(n);
        } else if (/^\d+$/.test(part)) {
            numbers.push(Number(part));
        }
    }
    return numbers;
};

/**
 * The model cites excerpts as "[1]"; printed as is (and on-device models also
 * write "[Note 1]", "【1】" or numbers that match no excerpt) they read as stray
 * brackets. Valid citations become superscript numbers matching the source
 * chips under the answer, the rest are dropped. `cited` lists the excerpts the
 * answer refers to, in order of first use.
 */
export const renderAnswerCitations = (answer: string, sourceCount: number): { text: string; cited: number[] } => {
    const cited: number[] = [];
    const lines: string[] = [];
    for (const line of (answer || '').split('\n')) {
        let hadCitation = false;
        // "[1][2]" must not read as "¹²" (twelve).
        let lastEnd = -1;
        let lastRendered = '';
        const rendered = line.replace(CITATION_REGEX, (match: string, group: string, offset: number) => {
            hadCitation = true;
            const valid = Array.from(new Set(citedNumbers(group).filter((n) => n >= 1 && n <= sourceCount)));
            valid.forEach((n) => { if (!cited.includes(n)) cited.push(n); });
            const out = valid.map(toSuperscript).join(',');
            if (lastEnd !== offset) lastRendered = '';
            const joined = out && lastRendered ? `,${out}` : out;
            if (out) lastRendered = out;
            lastEnd = offset + match.length;
            return joined;
        });
        // "Sources: [1], [2]" on its own line repeats the chips below the answer.
        if (hadCitation && CITATION_LABEL_ONLY.test(rendered.replace(SUPERSCRIPT_RUN, ' '))) continue;
        lines.push(rendered);
    }
    const text = lines.join('\n')
        // "milk¹ ." -> "milk¹."
        .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹])[ \t]+([.,;:!?)])/g, '$1$2')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return { text, cited };
};

const normalizeForMatch = (text: string): string => (text || '').toLowerCase().replace(/ё/g, 'е');

// Inflectional endings a list-search word may lose, longest first. Only a real
// ending is cut: cutting any two letters made "annazz" find "Anna" (P3-13).
const LIST_SEARCH_ENDINGS = [
    // Russian (nouns, adjectives, verbs)
    'ями', 'ами', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ость', 'ться', 'тся',
    'ах', 'ях', 'ам', 'ям', 'ом', 'ем', 'ой', 'ей', 'ий', 'ый', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ую', 'юю', 'ов', 'ев',
    'ть', 'ет', 'ит', 'ют', 'ут', 'ат', 'ят',
    'а', 'я', 'ы', 'и', 'у', 'ю', 'е', 'о', 'ь',
    // English and other Latin-script plurals and verb forms
    'ings', 'ing', 'ies', 'es', 'ed', 's',
];
const MIN_LIST_STEM = 4;

const listSearchStem = (word: string): string => {
    if (word.length < 6) return word;
    for (const ending of LIST_SEARCH_ENDINGS) {
        if (word.endsWith(ending) && word.length - ending.length >= MIN_LIST_STEM) {
            return word.slice(0, -ending.length);
        }
    }
    return word;
};

/**
 * Query words the list search looks for. A long word loses an inflectional
 * ending so other forms still match ("запуска" finds "запуск", "meetings"
 * finds "meeting"); a word without one is looked for whole.
 */
export const listSearchTerms = (query: string): string[] =>
    Array.from(new Set(tokenize(query).map(listSearchStem)));

/**
 * Text cut into plain and matching pieces, for highlighting the search words in
 * results. Case and ё/е do not matter; the pieces join back to the text.
 */
export const splitSearchHighlights = (text: string, terms: string[]): { text: string; match: boolean }[] => {
    const source = text || '';
    const wanted = terms.filter((term) => term.length > 0);
    if (!source || wanted.length === 0) return [{ text: source, match: false }];
    const lower = normalizeForMatch(source);
    // Lower-casing can change a string's length (rare scripts): no highlight then.
    if (lower.length !== source.length) return [{ text: source, match: false }];
    const marks = new Array<boolean>(source.length).fill(false);
    for (const term of wanted) {
        let from = 0;
        for (;;) {
            const at = lower.indexOf(term, from);
            if (at < 0) break;
            for (let index = at; index < at + term.length; index += 1) marks[index] = true;
            from = at + term.length;
        }
    }
    const pieces: { text: string; match: boolean }[] = [];
    for (let index = 0; index < source.length; index += 1) {
        const last = pieces[pieces.length - 1];
        if (last && last.match === marks[index]) last.text += source[index];
        else pieces.push({ text: source[index], match: marks[index] });
    }
    return pieces;
};

/**
 * The list search: every query word must occur somewhere in the note (title, text,
 * versions), in any order. Runs over decrypted plain text, never markup.
 */
export const matchesListQuery = (haystack: string, terms: string[]): boolean => {
    if (terms.length === 0) return true;
    const text = normalizeForMatch(haystack);
    return terms.every((term) => text.includes(term));
};

/**
 * The line a search word was found on, cut around the first match, for a note
 * card whose visible lines do not show it ("…ask Anna about the invoice…").
 * Null when nothing matches or the visible text already shows a match.
 */
export const searchSnippet = (
    text: string,
    terms: string[],
    visibleText: string,
    { before = 28, maxChars = 110 }: { before?: number; maxChars?: number } = {},
): string | null => {
    const wanted = terms.filter((term) => term.length > 0);
    if (!text || wanted.length === 0) return null;
    const visible = normalizeForMatch(visibleText);
    if (wanted.some((term) => visible.includes(term))) return null;
    const lower = normalizeForMatch(text);
    if (lower.length !== text.length) return null;
    let at = -1;
    for (const term of wanted) {
        const index = lower.indexOf(term);
        if (index >= 0 && (at < 0 || index < at)) at = index;
    }
    if (at < 0) return null;
    const lineStart = text.lastIndexOf('\n', at) + 1;
    const nextBreak = text.indexOf('\n', at);
    const lineEnd = nextBreak < 0 ? text.length : nextBreak;
    let start = Math.max(lineStart, at - before);
    if (start > lineStart) {
        // Start on a word, not in the middle of one.
        const space = text.indexOf(' ', start);
        if (space >= 0 && space < at) start = space + 1;
    }
    let end = Math.min(lineEnd, start + maxChars);
    if (end < lineEnd) {
        const space = text.lastIndexOf(' ', end);
        if (space > at) end = space;
    }
    const body = text.slice(start, end).trim();
    if (!body) return null;
    return `${start > lineStart ? '…' : ''}${body}${end < lineEnd ? '…' : ''}`;
};
