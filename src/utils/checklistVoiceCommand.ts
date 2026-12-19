/**
 * Local fallback for a spoken "tick this item" when the voice agent treated the
 * recording as dictation: if the phrase names an unchecked checklist item and
 * clearly says it is done ("купил молоко", "отметь молоко", "mark milk done"),
 * that item is checked. Anything else (a negation, a question, a plain
 * mention of the item, or a story that happens to name it: "мама сказала, что
 * купила хлеб", "check the milk in the fridge") leaves the list alone and the
 * phrase is dictated.
 *
 * Pure, so it can be unit tested (tests/checklistVoiceCommand.test.cjs).
 */
import { isRichHtmlContent, richContentToAgentMarkdown } from './richContent';

const CHECKLIST_MUTABLE_LINE_REGEX = /^(\s*[-*]\s*)\[(?:([ xX]))?\](\s*)(.*)$/;
const RICH_TASK_ITEM_BLOCK_REGEX = /<li\b(?=[^>]*data-type=(["'])taskItem\1)[^>]*>[\s\S]*?<\/li>/gi;
const RICH_CHECKBOX_INPUT_TAG_REGEX = /<input\b(?=[^>]*type=(["'])checkbox\1)[^>]*>/i;
const RICH_DATA_CHECKED_ATTR_REGEX = /data-checked=(["'])(true|false)\1/i;
const RICH_BOOLEAN_CHECKED_ATTR_REGEX = /\schecked(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?/i;

export const normalizeChecklistCommandText = (value: string): string =>
    (value || '')
        .toLocaleLowerCase()
        .replace(/ /g, ' ')
        .replace(/[‘’ʼ]/g, "'")
        .replace(/\s+/g, ' ')
        .trim();

export type ParsedChecklistItem = {
    checked: boolean;
    text: string;
};

export const parseChecklistLineForCommandFallback = (line: string): ParsedChecklistItem | null => {
    const match = line.match(CHECKLIST_MUTABLE_LINE_REGEX);
    if (!match) return null;

    const text = normalizeChecklistCommandText(match[4] || '');
    if (!text) return null;

    return {
        checked: typeof match[2] === 'string' && match[2].toLowerCase() === 'x',
        text,
    };
};

export const parseChecklistItemsForCommandFallback = (content: string): ParsedChecklistItem[] => {
    if (!content) return [];

    if (!isRichHtmlContent(content)) {
        return (content || '')
            .split(/\r?\n/)
            .map(parseChecklistLineForCommandFallback)
            .filter((item): item is ParsedChecklistItem => !!item);
    }

    return Array.from(content.matchAll(RICH_TASK_ITEM_BLOCK_REGEX))
        .map((match) => parseChecklistLineForCommandFallback(richContentToAgentMarkdown(match[0])))
        .filter((item): item is ParsedChecklistItem => !!item);
};

const updateMarkdownChecklistItemsCheckedPreservingFormat = (
    content: string,
    itemTextsToCheck: Set<string>,
): string | null => {
    if (!content || itemTextsToCheck.size === 0) return null;

    let changed = false;
    const nextContent = content.replace(/^(\s*[-*]\s*)\[(?:([ xX]))?\](\s*)(.*)$/gm, (line, prefix, marker, spacing, text) => {
        const normalizedItemText = normalizeChecklistCommandText(text || '');
        const isChecked = typeof marker === 'string' && marker.toLowerCase() === 'x';
        if (!normalizedItemText || isChecked || !itemTextsToCheck.has(normalizedItemText)) {
            return line;
        }

        changed = true;
        return `${prefix}[x]${spacing}${text}`;
    });

    return changed ? nextContent : null;
};

const setRichTaskItemCheckedState = (block: string, checked: boolean): string => {
    let nextBlock = block;

    if (RICH_DATA_CHECKED_ATTR_REGEX.test(nextBlock)) {
        nextBlock = nextBlock.replace(
            RICH_DATA_CHECKED_ATTR_REGEX,
            (_match, quote: string) => `data-checked=${quote}${checked ? 'true' : 'false'}${quote}`
        );
    } else {
        nextBlock = nextBlock.replace(/^<li\b/i, `<li data-checked="${checked ? 'true' : 'false'}"`);
    }

    nextBlock = nextBlock.replace(RICH_CHECKBOX_INPUT_TAG_REGEX, (inputTag) => {
        const hasCheckedAttr = RICH_BOOLEAN_CHECKED_ATTR_REGEX.test(inputTag);
        if (checked) {
            if (hasCheckedAttr) return inputTag;
            return inputTag.replace(/\/?>$/, (closing) => ` checked${closing}`);
        }

        return inputTag.replace(RICH_BOOLEAN_CHECKED_ATTR_REGEX, '');
    });

    return nextBlock;
};

const updateRichChecklistItemsCheckedPreservingFormat = (
    content: string,
    itemTextsToCheck: Set<string>,
): string | null => {
    if (!content || itemTextsToCheck.size === 0) return null;

    let changed = false;
    const nextContent = content.replace(RICH_TASK_ITEM_BLOCK_REGEX, (block) => {
        const parsedItem = parseChecklistLineForCommandFallback(richContentToAgentMarkdown(block));
        if (!parsedItem || parsedItem.checked || !itemTextsToCheck.has(parsedItem.text)) {
            return block;
        }

        const updatedBlock = setRichTaskItemCheckedState(block, true);
        changed = changed || updatedBlock !== block;
        return updatedBlock;
    });

    return changed ? nextContent : null;
};

// ---- Intent of the words around the item name --------------------------------

const WORD_REGEX = /[\p{L}\p{N}']+/gu;

/** "не купил", "ещё не", "пока не", "нет", "not", "don't", "haven't", "no". */
const NEGATION_WORDS = new Set([
    'не', 'нет', 'ни', 'нельзя', 'никогда',
    'not', 'no', 'never', 'nope', 'cannot', 'dont', 'didnt', 'havent', 'hasnt',
    'isnt', 'arent', 'wasnt', 'werent', 'wont', 'cant', 'doesnt', 'shouldnt', 'couldnt', 'wouldnt',
]);

/** Asking to take a tick away is not a reason to set one. */
const UNCHECK_WORD_REGEX = /^(?:un(?:check|mark|tick)\w*|сним\w*|снят\w*|снима\w*)$/;

const RU_QUESTION_WORDS = new Set([
    'ли', 'разве', 'неужели', 'что', 'когда', 'где', 'зачем', 'почему', 'как', 'кто',
    'сколько', 'какой', 'какая', 'какое', 'какие', 'куда', 'чей',
]);
const EN_QUESTION_OPENERS = new Set([
    'did', 'do', 'does', 'have', 'has', 'is', 'are', 'was', 'were', 'should', 'can',
    'could', 'would', 'will', 'what', 'when', 'where', 'why', 'how', 'who', 'which', 'whether',
]);

/** Words that say the item is done or ask to tick it. */
const RU_DONE_STEM_REGEX = /^(?:отмет|отмеч|помет|помеч|выполн|сделал|сделан|готов(?![иляю])|купил|куплен|взял|забрал|закрыл|закрыт|закончил|законч|вычеркн|зачеркн|галочк|галк|оплатил|оплачен|отправил|отправлен|позвонил|сдал|завершил|заверш)/;
const EN_DONE_WORDS = new Set([
    'mark', 'marked', 'check', 'checked', 'tick', 'ticked', 'done', 'bought', 'completed',
    'complete', 'finished', 'finish', 'got', 'cross', 'crossed', 'picked', 'purchased',
    'paid', 'sent', 'called', 'did', 'ready',
]);

const wordsOf = (text: string): string[] =>
    (text.match(WORD_REGEX) || []).map((word) => word.replace(/'/g, ''));

/** A done word in any form: allowed in a tick phrase ("отметь как выполненное"). */
const isDoneWordForm = (word: string): boolean => RU_DONE_STEM_REGEX.test(word) || EN_DONE_WORDS.has(word);

/**
 * Full adjective/participle endings: "купленный хлеб", "готовое", "выполненное"
 * describe a thing, they do not report that the speaker did it.
 */
const RU_ADJECTIVE_ENDING_REGEX = /(?:ый|ий|ая|яя|ое|ее|ые|ие|ого|его|ому|ему|ым|им|ых|их|ую|юю|ой|ей|ыми|ими)$/;

/**
 * A word that by itself says something is done or asks to tick it: a past
 * verb ("купил", "купила", "позвонили"), a short participle ("куплено",
 * "готово") or a request ("отметь", "mark"). Not "купленный" or "готовить".
 */
const isDoneSignalWord = (word: string): boolean =>
    EN_DONE_WORDS.has(word) || (RU_DONE_STEM_REGEX.test(word) && !RU_ADJECTIVE_ENDING_REGEX.test(word));

const isNegationWord = (word: string): boolean => NEGATION_WORDS.has(word);

/**
 * Whether the words spoken around a checklist item ask to tick it.
 * `transcript` is the whole normalized phrase, `residual` the same phrase with
 * the item names taken out.
 */
export const isChecklistCheckIntent = (transcript: string, residual: string): boolean => {
    const normalized = normalizeChecklistCommandText(transcript);
    if (!normalized || normalized.includes('?') || normalized.includes('¿')) return false;

    const allWords = wordsOf(normalized);
    if (allWords.some((word) => isNegationWord(word) || UNCHECK_WORD_REGEX.test(word))) return false;
    if (allWords.some((word) => word === 'ли' || word === 'разве' || word === 'неужели')) return false;
    const first = allWords[0] || '';
    if (RU_QUESTION_WORDS.has(first) || EN_QUESTION_OPENERS.has(first)) return false;

    const residualWords = wordsOf(normalizeChecklistCommandText(residual));
    return residualWords.some(isDoneSignalWord);
};

// ---- Which done word fits which item ----------------------------------------

type DoneKind = 'buy' | 'call' | 'pay' | 'send';

/** What a done word reports; null for a word that fits any item ("отметь", "сделал", "done"). */
const doneWordKind = (word: string): DoneKind | null => {
    if (/^(?:купил|куплен|взял|забрал|приобр)/.test(word) || ['bought', 'got', 'purchased', 'picked', 'grabbed'].includes(word)) return 'buy';
    if (/^(?:позвонил|созвонил|дозвонил)/.test(word) || ['called', 'phoned', 'rang'].includes(word)) return 'call';
    if (/^(?:оплатил|оплачен|заплатил)/.test(word) || word === 'paid') return 'pay';
    if (/^(?:отправил|отправлен|отослал)/.test(word) || ['sent', 'emailed', 'texted'].includes(word)) return 'send';
    return null;
};

/** What an item asks to do, from its opening verb ("Позвонить маме" → call). */
const itemLeadKind = (itemText: string): DoneKind | null => {
    const first = wordsOf(itemText)[0] || '';
    if (/^(?:купить|взять|забрать|приобрести)$/.test(first) || ['buy', 'get', 'pick', 'grab'].includes(first)) return 'buy';
    if (/^(?:позвонить|созвониться|дозвониться)$/.test(first) || first === 'call') return 'call';
    if (/^(?:оплатить|заплатить)$/.test(first) || first === 'pay') return 'pay';
    if (/^(?:отправить|отослать|послать)$/.test(first) || ['send', 'email', 'text'].includes(first)) return 'send';
    return null;
};

/**
 * Whether the phrase's done words can report this item: "купила" does not
 * report "Позвонить маме" ("Мама купила хлеб" names mom, but nobody called).
 */
const doneWordsFitItem = (item: ParsedChecklistItem, residualWords: string[]): boolean => {
    const wanted = itemLeadKind(item.text);
    if (!wanted) return true;
    return residualWords.some((word) => {
        if (!isDoneSignalWord(word)) return false;
        const kind = doneWordKind(word);
        return kind === null || kind === wanted;
    });
};

// ---- Which items a phrase names ---------------------------------------------

/** Words that do not name the thing in an item ("2 кг помидоров", "buy the milk"). */
const ITEM_STOP_WORDS = new Set([
    'и', 'в', 'во', 'на', 'с', 'со', 'для', 'к', 'по', 'за', 'из', 'у', 'о', 'об', 'а', 'или', 'ещё', 'еще', 'немного',
    'the', 'a', 'an', 'to', 'of', 'for', 'and', 'or', 'some', 'more', 'up',
]);
const ITEM_UNIT_REGEX = /^(?:\d+(?:[.,]\d+)?|кг|г|гр|л|мл|шт|штук[аи]?|кило|килограмм\p{L}*|грамм\p{L}*|литр\p{L}*|пачк\p{L}*|бутылк\p{L}*|упаковк\p{L}*|банк[аи]|kg|g|lbs?|l|ml|pcs|packs?|bottles?|x\d*)$/u;
/** Amounts said as words: Whisper writes "два кило" as often as "2 кг". */
const ITEM_NUMBER_WORDS = new Set([
    'один', 'одна', 'одно', 'одну', 'два', 'две', 'двух', 'три', 'трёх', 'трех', 'четыре', 'четырёх', 'четырех',
    'пять', 'шесть', 'семь', 'восемь', 'девять', 'десять', 'десяток', 'дюжину', 'полкило', 'полтора', 'полторы',
    'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'dozen', 'half',
]);
const isQuantityWord = (word: string): boolean => ITEM_UNIT_REGEX.test(word) || ITEM_NUMBER_WORDS.has(word);
/**
 * "Пол" is half only before a unit ("пол кило сыра"); on its own it is the
 * floor ("помыл пол") or a word Whisper misheard, and must not pass for an amount.
 */
const HALF_WORD = 'пол';
const quantityFlags = (words: string[]): boolean[] =>
    words.map((word, i) => isQuantityWord(word)
        || (word === HALF_WORD && i + 1 < words.length && ITEM_UNIT_REGEX.test(words[i + 1])));
/** An item that opens with what to do with the thing ("Купить помидоры", "Buy milk"). */
const ITEM_LEAD_VERBS_EN = new Set([
    'buy', 'get', 'call', 'pay', 'send', 'pick', 'do', 'make', 'finish', 'order', 'book', 'take', 'grab',
    'write', 'email', 'text', 'return', 'fix', 'clean', 'wash', 'cook', 'bring',
]);
const isRussianInfinitive = (word: string): boolean => word.length > 3 && /(?:ть|ти|чь|ться|тись)$/.test(word);

/** The words of an item that name its thing: "Купить 2 кг помидоров" → ["помидоров"]. */
const itemKeyWords = (itemText: string): string[] => {
    const words = wordsOf(itemText);
    const rest = words.length > 1 && (isRussianInfinitive(words[0]) || ITEM_LEAD_VERBS_EN.has(words[0]))
        ? words.slice(1)
        : words;
    const quantity = quantityFlags(rest);
    const keys = rest.filter((word, i) => !ITEM_STOP_WORDS.has(word) && !quantity[i]);
    return keys.length > 0 ? keys : words;
};

const sharedPrefixLength = (a: string, b: string): number => {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
    return i;
};

/**
 * Two forms of one word: "помидоры"/"помидоров", "молоко"/"молока",
 * "tomato"/"tomatoes". Not "кот"/"котлеты" or "молоко"/"молодой".
 */
export const sameWordStem = (left: string, right: string): boolean => {
    const a = left.replace(/ё/g, 'е');
    const b = right.replace(/ё/g, 'е');
    if (a === b) return true;
    const shorter = Math.min(a.length, b.length);
    const longer = Math.max(a.length, b.length);
    const shared = sharedPrefixLength(a, b);
    if (shorter <= 3) return shared === shorter && longer - shorter <= 2;
    // English adds endings ("tomato"/"tomatoes") but does not change them ("milk"/"mild").
    if (/^[a-z']+$/.test(a) && /^[a-z']+$/.test(b)) return shared === shorter && longer - shorter <= 3;
    // One changed ending letter; two in long words ("ребёнок"/"ребёнка").
    return shared >= 3 && shared >= shorter - (shorter >= 7 ? 2 : 1) && shared >= longer - 3;
};

type ChecklistMentions = {
    /** Unchecked items the phrase names. */
    items: ParsedChecklistItem[];
    /** The phrase's words that are not part of an item name. */
    residualWords: string[];
};

/**
 * The unchecked items a phrase names, matched by word forms: "я купил
 * помидоры" names "Купить помидоры" and "2 кг помидоров".
 */
export const findMentionedChecklistItems = (content: string, transcript: string): ChecklistMentions => {
    const normalizedTranscript = normalizeChecklistCommandText(transcript);
    const transcriptWords = wordsOf(normalizedTranscript);
    const transcriptQuantity = quantityFlags(transcriptWords);
    const exactForm = (word: string): string => word.replace(/ё/g, 'е');
    const candidates = parseChecklistItemsForCommandFallback(content)
        .filter((item) => !item.checked && item.text.length >= 2)
        .map((item, order) => {
            const keys = itemKeyWords(item.text);
            const exact = keys.filter((key) => transcriptWords.some((word) => exactForm(word) === exactForm(key))).length;
            return { item, keys, exact, order };
        })
        // One spoken word names one item: the fuller name ("молоко миндальное"
        // over "молоко") and the exact form ("сырки" over "сыр") claim it first.
        .sort((a, b) => b.keys.length - a.keys.length || b.exact - a.exact || a.order - b.order);
    const consumed = new Set<number>();
    const items: ParsedChecklistItem[] = [];
    for (const { item, keys } of candidates) {
        const used: number[] = [];
        const free = (i: number): boolean => !used.includes(i) && !consumed.has(i);
        for (const key of keys) {
            // An amount ("пол кило") does not name a thing ("Помыть пол").
            const fits = (i: number): boolean => free(i) && (!transcriptQuantity[i] || isQuantityWord(key));
            let index = transcriptWords.findIndex((word, i) => fits(i) && exactForm(word) === exactForm(key));
            if (index < 0) index = transcriptWords.findIndex((word, i) => fits(i) && sameWordStem(word, key));
            if (index >= 0) used.push(index);
        }
        const required = keys.length <= 2 ? keys.length : keys.length - Math.floor(keys.length / 3);
        if (keys.length > 0 && used.length >= required) {
            items.push(item);
            used.forEach((index) => consumed.add(index));
        }
    }
    return {
        items,
        residualWords: transcriptWords.filter((_word, index) => !consumed.has(index)),
    };
};

/** Whether the phrase names any unchecked checklist item of the note. */
export const transcriptMentionsChecklistItem = (content: string, transcript: string): boolean =>
    findMentionedChecklistItems(content, transcript).items.length > 0;

const tickItems = (content: string, items: ParsedChecklistItem[]): string | null => {
    const itemTextsToCheck = new Set(items.map((item) => item.text));
    return isRichHtmlContent(content)
        ? updateRichChecklistItemsCheckedPreservingFormat(content, itemTextsToCheck)
        : updateMarkdownChecklistItemsCheckedPreservingFormat(content, itemTextsToCheck);
};

// ---- Instant tick, before any AI ----------------------------------------------

/** Words a plain "I bought the tomatoes" may have besides the items and the done word. */
const PURE_TICK_WORDS = new Set([
    'я', 'мы', 'уже', 'всё', 'все', 'вот', 'только', 'тоже', 'и', 'а', 'ну', 'сегодня', 'сейчас', 'наконец',
    'это', 'их', 'его', 'её', 'ее', 'пункт', 'пункты', 'как', 'что',
    'i', 'ive', 'we', 'weve', 'have', 'has', 'already', 'just', 'and', 'also', 'today', 'now', 'finally',
    'the', 'a', 'some', 'it', 'them', 'as', 'item', 'items', 'off',
    // Hesitations Whisper keeps ("Э-э, купил молоко", "Uh, got the milk").
    'э', 'ээ', 'эээ', 'эм', 'м', 'мм', 'хм', 'uh', 'um', 'umm', 'uhm', 'er', 'erm', 'hmm', 'mm',
]);
const MAX_PURE_TICK_WORDS = 15;

/**
 * "Я купил помидоры", "Позвонил маме", "Bought milk and bread": a short phrase
 * that only says named items are done. Ticked at once, before the voice agent,
 * on every route (no model, no network). Anything more ("купил молоко, добавь
 * сыр") is left to the agent; null then.
 */
export const resolvePureChecklistTick = (content: string, transcript: string): string | null => {
    const normalizedTranscript = normalizeChecklistCommandText(transcript);
    if (!normalizedTranscript || wordsOf(normalizedTranscript).length > MAX_PURE_TICK_WORDS) return null;
    const { items, residualWords } = findMentionedChecklistItems(content, normalizedTranscript);
    if (items.length === 0 || residualWords.length === 0) return null;
    if (!isChecklistCheckIntent(normalizedTranscript, residualWords.join(' '))) return null;
    // An amount said with the item ("купил 2 кг помидоров") is part of naming it.
    const quantity = quantityFlags(residualWords);
    const onlyDoneWords = residualWords.every((word, i) =>
        PURE_TICK_WORDS.has(word) || quantity[i] || isDoneWordForm(word));
    if (!onlyDoneWords) return null;
    // Every named item must be one the done words can report, else the phrase
    // is about something else ("Мама купила хлеб" and "Позвонить маме").
    if (!items.every((item) => doneWordsFitItem(item, residualWords))) return null;
    return tickItems(content, items);
};

/**
 * The content with the unchecked items the phrase names ticked, or null when
 * the phrase is not a tick command (then it is dictated as usual). Runs when
 * the voice agent took the recording for dictation, so it is no looser than
 * the instant tick: the phrase must be a short report made only of the items,
 * done words and filler. Any other word ("сказала", "вчера", "about", "in the
 * fridge") makes it a story that mentions an item, and a wrong tick is worse
 * than a missed one (the user ticks it by hand; a wrong one goes unnoticed).
 */
export const resolveDirectChecklistCheckFallback = (content: string, transcript: string): string | null =>
    resolvePureChecklistTick(content, transcript);

// ---- The agent only ticked items -------------------------------------------------

const comparableChecklistText = (markdown: string): string => markdown
    .split(/\r?\n/)
    .map((line) => line.replace(/^(\s*[-*]\s*)\[(?:[ xX])?\]/, '$1[ ]').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');

/**
 * When the voice agent's new note text differs from the note only by items it
 * ticked ("купил молоко, и хлеб тоже"), the same items ticked in the note as it
 * is (rich formatting kept), so the tick lands in place and not in a new
 * version. Null for any other change (an item added, removed, unticked, text).
 */
export const applyAgentTicksInPlace = (before: string, after: string): string | null => {
    const beforeMarkdown = isRichHtmlContent(before) ? richContentToAgentMarkdown(before) : before;
    const afterMarkdown = isRichHtmlContent(after) ? richContentToAgentMarkdown(after) : after;
    if (comparableChecklistText(beforeMarkdown) !== comparableChecklistText(afterMarkdown)) return null;
    const beforeItems = parseChecklistItemsForCommandFallback(beforeMarkdown);
    const afterItems = parseChecklistItemsForCommandFallback(afterMarkdown);
    if (beforeItems.length === 0 || beforeItems.length !== afterItems.length) return null;
    const ticked: ParsedChecklistItem[] = [];
    for (let i = 0; i < beforeItems.length; i += 1) {
        if (beforeItems[i].checked && !afterItems[i].checked) return null;
        if (!beforeItems[i].checked && afterItems[i].checked) ticked.push(beforeItems[i]);
    }
    return ticked.length > 0 ? tickItems(before, ticked) : null;
};

/**
 * Ticks one checklist item, found by its text, keeping the note's format
 * (Markdown or the rich editor's HTML). For a home-screen widget's tick,
 * applied by the app; null when the item is not there or already done.
 */
export const checkChecklistItemByText = (content: string, itemText: string): string | null => {
    const wanted = normalizeChecklistCommandText(itemText);
    if (!content || !wanted) return null;
    const items = new Set([wanted]);
    return isRichHtmlContent(content)
        ? updateRichChecklistItemsCheckedPreservingFormat(content, items)
        : updateMarkdownChecklistItemsCheckedPreservingFormat(content, items);
};
