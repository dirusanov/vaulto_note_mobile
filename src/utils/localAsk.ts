/**
 * "Ask your notes" answered by the on-device model. Small models (Qwen3.5 0.8B-4B on
 * a phone CPU) need a short prompt of their own, a plain marker instead of a polite
 * "not found" sentence, fewer and only relevant excerpts, and a way to skip the
 * model when the notes plainly do not hold the answer. Pure logic, no React Native.
 */
import { buildNoteSources, excerptForQuestion, NoteSource, queryTerms, SearchableNote, tokenize } from './noteSearch';

/** What the model replies when the excerpts do not answer the question. */
export const NOT_FOUND_MARKER = 'NOT_FOUND';

/** Answers are a sentence or a short list; a cap also cuts a looping small model early. */
export const LOCAL_ASK_MAX_TOKENS = 256;

/** The context budget for on-device Ask: 4 excerpts, ~1000 tokens in all. */
export const LOCAL_ASK_SOURCES = { limit: 4, perNoteChars: 900, totalChars: 3200 };

/**
 * Replaces the "writing assistant" prompt used for Improve: that one says "write in
 * the language of the note", which made the model answer a Russian question about
 * an English note in English, or in a mix of both.
 */
export const LOCAL_ASK_SYSTEM_PROMPT = [
    "You answer questions about the user's private notes, using only the numbered note excerpts you are given.",
    'Answer in the language of the question, even when the notes are in another language: translate what you take from them.',
    'Cite the excerpts you use as [1], [2]. Be brief: one or two sentences, or a short list.',
    'Unchecked checklist items ("- [ ]") are open tasks; checked ones ("- [x]") are done.',
    `If the excerpts do not contain the answer, reply with exactly ${NOT_FOUND_MARKER} and nothing else.`,
    'Never invent facts, numbers, dates, names or passwords that are not in the excerpts.',
    'Example. Question: "When is the dentist?" Answer: "On 23 December at 14:30 [2]."',
].join('\n');

/** The user turn: excerpts first, the question last, where a small model attends best. */
export const buildLocalAskPrompt = (question: string, sourcesText: string): string =>
    `Notes:\n${sourcesText}\n\nQuestion: ${question.trim()}`;

const MARKER_REGEX = /[`*_"'«»]*\s*NOT[_ ]FOUND\s*[`*_"'«».!]*/gi;

/**
 * The model's reply as shown: `notFound` when it used the marker (alone or in front
 * of an excuse), otherwise the text with any stray marker removed.
 */
export const parseLocalAskAnswer = (raw: string): { notFound: boolean; text: string } => {
    const text = (raw || '').trim();
    if (/^[`*_"'«»\s]*NOT[_ ]FOUND/i.test(text)) return { notFound: true, text: '' };
    const cleaned = text.replace(MARKER_REGEX, ' ').replace(/[ \t]{2,}/g, ' ').trim();
    // "NOT_FOUND [1]" or the marker after an empty preamble.
    if (!cleaned.replace(/[\s.,;:!?\-–—[\]\d]+/g, '')) return { notFound: !!text, text: '' };
    return { notFound: false, text: cleaned };
};

/** Text streamed so far, without the start of a marker that is still being written. */
export const streamingAnswerPreview = (partial: string): string => {
    const text = (partial || '').replace(/^[`*_"'«»\s]+/, '');
    const head = text.toUpperCase().replace(' ', '_');
    if (!text || NOT_FOUND_MARKER.startsWith(head) || head.startsWith(NOT_FOUND_MARKER)) return '';
    return parseLocalAskAnswer(partial).text;
};

// Word starts of questions about a period, a summary, tasks or shopping: their answer
// may be in notes that share no word with the question, so recent notes are read.
const BROAD_PREFIXES = [
    // English
    'week', 'today', 'yesterday', 'tomorrow', 'month', 'recent', 'lately', 'latest', 'summar', 'overview', 'task',
    'todo', 'pending', 'unfinished', 'open', 'planned', 'agenda', 'buy', 'shop', 'grocer',
    // Russian
    'недел', 'сегодн', 'вчера', 'завтр', 'месяц', 'недавн', 'последн', 'итог', 'кратк', 'сводк', 'резюм', 'обзор',
    'задач', 'дела', 'заплан', 'открыт', 'несдел', 'незакр', 'куп', 'покуп', 'магазин',
    // German, Spanish, French, Portuguese
    'woche', 'heute', 'gestern', 'monat', 'zusammen', 'fasse', 'aufgabe', 'offen', 'geplant', 'einkauf', 'kaufen',
    'semana', 'hoy', 'ayer', 'resum', 'tarea', 'pendiente', 'planeé', 'compra',
    'semaine', 'aujourd', 'hier', 'mois', 'résum', 'tâche', 'prévu', 'acheter', 'courses',
    'hoje', 'ontem', 'tarefa', 'aberta', 'planejei',
    // Hindi, Arabic
    'हफ़्त', 'हफ्त', 'सप्ताह', 'सारांश', 'योजना', 'बाकी', 'काम',
    'الأسبوع', 'أسبوع', 'لخص', 'لخّص', 'ملخص', 'المهام', 'مهام', 'خطط',
];

/** A question about a period, a summary, open tasks or shopping rather than a fact. */
export const isBroadQuestion = (question: string): boolean =>
    tokenize(question).some((word) => BROAD_PREFIXES.some((prefix) => word.startsWith(prefix)));

// Scripts written without spaces: a whole clause is one "word", so the search cannot
// tell "no match" from "not split".
const UNSPACED_SCRIPT = /[぀-ヿ㐀-䶿一-鿿가-힯]/;

/** Whether "no word of the question is in any note" can be told reliably. */
export const canTellNoMatch = (question: string): boolean => {
    const terms = queryTerms(question);
    return terms.length > 0 && !terms.some((term) => UNSPACED_SCRIPT.test(term));
};

export type LocalAskPlan =
    | { kind: 'no-notes'; sources: NoteSource[] }
    // No word of the question is in any note: answer "not found" without the model.
    | { kind: 'not-found'; sources: NoteSource[] }
    | { kind: 'answer'; sources: NoteSource[] };

/**
 * The excerpts for the on-device model, or no model run at all. A narrow question
 * gets only notes that share a word with it (recent filler makes a small model answer
 * "from what there is"); a broad one, a period summary, or a question the search
 * cannot judge also gets recent notes.
 */
export const planLocalAsk = (
    notes: SearchableNote[],
    question: string,
    { recentOnly = false }: { recentOnly?: boolean } = {},
): LocalAskPlan => {
    const sources = buildNoteSources(notes, question, LOCAL_ASK_SOURCES);
    if (sources.length === 0) return { kind: 'no-notes', sources: [] };
    const broad = recentOnly || isBroadQuestion(question);
    const matched = sources.filter((source) => source.matched);
    if (matched.length > 0) {
        // Matched notes come first, so their numbers stay 1..n.
        return { kind: 'answer', sources: broad ? sources : matched };
    }
    if (broad || !canTellNoMatch(question)) return { kind: 'answer', sources };
    return { kind: 'not-found', sources: [] };
};

/** The smallest model writes unreliable answers: it shows the found passages instead. */
export const usesFragmentsOnly = (modelKey: string | null | undefined): boolean => modelKey === 'qwen3.5-0.8b';

/** Short passages around the question's words, for the "found in your notes" view. */
export const askFragments = (
    sources: NoteSource[],
    question: string,
    maxChars = 280,
): { source: NoteSource; text: string }[] =>
    sources.map((source) => ({
        source,
        text: excerptForQuestion(source.excerpt.replace(/^… /, '').replace(/ …$/, ''), question, maxChars),
    }));
