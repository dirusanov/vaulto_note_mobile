/**
 * "Find tasks": the model returns action items as JSON; everything around that
 * (prompt with today's date, tolerant parsing, dedupe against the note's own
 * checklist, checklist Markdown, calendar event times) lives here so it can be
 * tested without React Native.
 */

export interface ExtractedTask {
    id: string;
    title: string;
    /** Local calendar date, YYYY-MM-DD. */
    date: string | null;
    /** Local time, HH:MM (24h). Only meaningful with a date. */
    time: string | null;
    /**
     * The words of the note the task came from, as the model quoted them and
     * only when they are really in the note. Used to play the source phrase.
     */
    quote?: string | null;
}

export interface TaskCalendarEvent {
    title: string;
    startDate: Date;
    endDate: Date;
    allDay: boolean;
}

const MAX_TASKS = 15;
const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_REGEX = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Same script ranges as noteSearch (no \p{…}: Hermes support is not assumed).
const WORD_REGEX = /[0-9A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]+/g;

const pad = (value: number): string => String(value).padStart(2, '0');

/** The device's local date (not UTC), so "today" matches what the user sees. */
export const localDateString = (date: Date): string =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const buildTaskExtractionPrompt = (now: Date): string => [
    'Extract the actionable tasks (to-dos, commitments, things to buy, call, send, book or prepare) from the note.',
    'Planned work with a deadline or an owner is a task too ("v2 ships on Thursday" → "Ship v2" on that date; "Anna owns QA" → "QA (Anna)").',
    `Today is ${WEEKDAYS[now.getDay()]}, ${localDateString(now)}. Resolve relative dates ("tomorrow", "on Thursday", "next week") to YYYY-MM-DD; a weekday means its next occurrence.`,
    'Return JSON only: {"tasks":[{"title":"...","date":"YYYY-MM-DD" or null,"time":"HH:MM" or null,"quote":"..."}]}.',
    'Titles: short imperative phrases in the language of the note, without the date. One task per action. Use only words and details from the note: do not add synonyms, categories or extra items.',
    'quote: the exact words of the note that state this task, copied verbatim, including its deadline words if any.',
    'Skip items already marked done ([x]), and facts or ideas that nobody has to act on. No tasks → {"tasks":[]}.',
    'A negated, cancelled or postponed action is not a task ("don\'t schedule the call yet", "звонок пока не назначай", "no need to call").',
    'A date or time belongs to a task only if it was said for that task; otherwise null.',
    `At most ${MAX_TASKS} tasks. Never invent tasks, dates or times that are not in the note.`,
].join(' ');

const validDate = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const match = value.trim().match(DATE_REGEX);
    if (!match) return null;
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const probe = new Date(year, month - 1, day);
    return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day
        ? value.trim()
        : null;
};

const validTime = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const match = value.trim().match(TIME_REGEX);
    return match ? `${pad(Number(match[1]))}:${match[2]}` : null;
};

const normalizeTitle = (title: string): string =>
    (title.toLowerCase().replace(/ё/g, 'е').match(WORD_REGEX) || []).join(' ');

const wordsOf = (text: string): string[] => text.toLowerCase().replace(/ё/g, 'е').match(WORD_REGEX) || [];
// Same crude stem as phraseTiming: "смету"/"смета", "sends"/"send".
const stem = (word: string): string => (word.length <= 4 ? word : word.slice(0, word.length === 5 ? 4 : 5));
const sourceStems = (source: string): Set<string> => new Set(wordsOf(source).map(stem));

/** Share of the quote's words that occur in the note (models paraphrase slightly). */
const quoteCoverage = (quote: string, stems: Set<string>): number => {
    const words = wordsOf(quote);
    if (!words.length) return 0;
    return words.filter((word) => stems.has(stem(word))).length / words.length;
};

/**
 * Drops list fragments the note never mentioned or that repeat the task
 * ("Buy milk, milk, dairy" from "buy milk" → "Buy milk", F-01). The first
 * fragment is the task itself and always stays.
 */
export const trimInventedTitleParts = (title: string, source: string): string => {
    const parts = title.split(/\s*,\s*/);
    if (parts.length < 2) return title;
    const stems = sourceStems(source);
    const seen = new Set(wordsOf(parts[0]).map(stem));
    const kept = [parts[0]];
    for (const part of parts.slice(1)) {
        const words = wordsOf(part).map(stem);
        if (!words.length) continue;
        const repeats = words.every((word) => seen.has(word));
        const invented = words.some((word) => !stems.has(word));
        if (repeats || invented) continue;
        words.forEach((word) => seen.add(word));
        kept.push(part);
    }
    return kept.join(', ');
};

// "не назначай", "пока не звони", "не надо звонить", "don't schedule", "no need to call".
// "Не забудь…" / "don't forget…" is a reminder to act, not a negation.
const NEGATION_PATTERNS: RegExp[] = [
    /(?:^|[^а-яё])не\s+(?:надо|нужно|стоит|будем|буду|станем|хочу|хотим|могу|можем)\s+([а-яё]+)/g,
    /(?:^|[^а-яё])не\s+(?!забу|забы|надо|нужно|стоит|будем|буду|станем|хочу|хотим|могу|можем|только|все|всё|очень|так|то(?![а-яё]))([а-яё]+)/g,
    /\b(?:don'?t|do not|doesn'?t|won'?t|will not|shouldn'?t|should not|never|no need to|not going to)\s+(?:need to\s+|have to\s+|yet\s+)?(?!forget\b)([a-z]+)/g,
];

const RUSSIAN_PAST_TENSE = /[аеиоуыя]л(?:а|и|о|ся|ась|ись|ось)?$/;

/** Clauses with a negated verb, as [verb stem, clause words]. */
const negatedClauses = (source: string): Array<{ verb: string; words: Set<string> }> => {
    const result: Array<{ verb: string; words: Set<string> }> = [];
    const text = source.toLowerCase().replace(/ё/g, 'е').replace(/[’]/g, "'");
    for (const clause of text.split(/[.!?;,\n]+|\s(?:а|но|and|but)\s/)) {
        for (const pattern of NEGATION_PATTERNS) {
            pattern.lastIndex = 0;
            for (const match of clause.matchAll(pattern)) {
                // "ещё не позвонил / не отправили" says it is not done yet: the
                // task is still open, unlike "не звони" or "не надо звонить".
                if (RUSSIAN_PAST_TENSE.test(match[1])) continue;
                result.push({ verb: stem(match[1]), words: new Set(wordsOf(clause).map(stem)) });
            }
        }
    }
    return result;
};

/**
 * A task built from a negated action ("звонок пока не назначай" → "Назначить
 * звонок"): its verb is negated in the note and the rest of the title (if any)
 * belongs to that same clause.
 */
export const isNegatedInSource = (title: string, source: string): boolean => {
    const titleStems = wordsOf(title).map(stem);
    if (!titleStems.length) return false;
    return negatedClauses(source).some(({ verb, words }) => {
        if (!titleStems.includes(verb)) return false;
        const rest = titleStems.filter((word) => word !== verb && word.length > 2);
        return rest.length === 0 || rest.some((word) => words.has(word));
    });
};

/** A task none of whose words occur in the note was made up. */
const groundedInSource = (title: string, stems: Set<string>): boolean => {
    const words = wordsOf(title).filter((word) => word.length > 2);
    if (words.length === 0 || words.some((word) => stems.has(stem(word)))) return true;
    // A title in another script than the note (a translated task) cannot be
    // compared word by word; only same-script titles are checked.
    const latin = /[a-z]/;
    const sourceHasLatin = Array.from(stems).some((word) => latin.test(word));
    return words.every((word) => latin.test(word)) !== sourceHasLatin;
};

/** Tolerates code fences, prose around the JSON and a bare array. */
export const parseExtractedTasks = (raw: string, source?: string, now: Date = new Date()): ExtractedTask[] => {
    const text = (raw || '').replace(/```(?:json)?/gi, '').trim();
    let parsed: unknown = null;
    const candidates = [text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1), text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)];
    for (const candidate of candidates) {
        if (!candidate) continue;
        try {
            parsed = JSON.parse(candidate);
            break;
        } catch {
            // try the next shape
        }
    }
    const list = Array.isArray(parsed) ? parsed : (parsed as { tasks?: unknown } | null)?.tasks;
    if (!Array.isArray(list)) return [];

    const seen = new Set<string>();
    const tasks: ExtractedTask[] = [];
    const stems = source === undefined ? null : sourceStems(source);
    for (const item of list) {
        const title = typeof item === 'string' ? item : (item as { title?: unknown })?.title;
        if (typeof title !== 'string') continue;
        let clean = title.replace(/^\s*(?:[-*•]\s*)?(?:\[[ xX]?\]\s*)?/, '').trim();
        if (source !== undefined && stems) {
            clean = trimInventedTitleParts(clean, source);
            if (!groundedInSource(clean, stems) || isNegatedInSource(clean, source)) continue;
        }
        const key = normalizeTitle(clean);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const rawQuote = (item as { quote?: unknown })?.quote;
        const quote = typeof rawQuote === 'string' && rawQuote.trim() && stems && quoteCoverage(rawQuote, stems) >= 0.6
            ? rawQuote.trim().slice(0, 400)
            : null;
        // With a quote, a date must be said in it: "…к пятнице, а звонок не
        // назначай" gives Friday to the estimate, not to the call.
        const dateEvidence = quote ?? source;
        const proposedDate = validDate((item as { date?: unknown })?.date);
        const proposedTime = validTime((item as { time?: unknown })?.time);
        const date = proposedDate && (dateEvidence === undefined || dateOccursInSource(proposedDate, dateEvidence, now, proposedTime)) ? proposedDate : null;
        tasks.push({
            id: `task-${tasks.length}`,
            title: clean,
            date,
            time: date && proposedTime && (dateEvidence === undefined || timeOccursInSource(date, proposedTime, dateEvidence, now)) ? proposedTime : null,
            quote,
        });
        if (tasks.length >= MAX_TASKS) break;
    }
    return tasks;
};

// A model can invent a perfectly valid date from the prompt's "today" even for
// "Buy milk.". Accept only dates supported by recognizable source expressions.
// This guards scheduling metadata; task ownership/meaning still needs review.

// Placeholders the spoken-number rewrite leaves in the text: a number that was
// said as a word, and a clock time said in words ("half past five", "пол
// шестого", "eleven thirty"), which may be morning or evening.
const SPOKEN = '\u0001';
const CLOCK = '\u0002';

const toMap = (groups: string[][], start = 0): Map<string, number> => {
    const map = new Map<string, number>();
    groups.forEach((words, index) => words.forEach((word) => map.set(word, index + start)));
    return map;
};
const RU_UNITS = toMap([
    ['один', 'одна', 'одну', 'одного', 'одной', 'одному'], ['два', 'две', 'двух', 'двум'], ['три', 'трех', 'трем'],
    ['четыре', 'четырех', 'четырем'], ['пять', 'пяти'], ['шесть', 'шести'], ['семь', 'семи'], ['восемь', 'восьми'],
    ['девять', 'девяти'], ['десять', 'десяти'], ['одиннадцать', 'одиннадцати'], ['двенадцать', 'двенадцати'],
    ['тринадцать', 'тринадцати'], ['четырнадцать', 'четырнадцати'], ['пятнадцать', 'пятнадцати'],
    ['шестнадцать', 'шестнадцати'], ['семнадцать', 'семнадцати'], ['восемнадцать', 'восемнадцати'],
    ['девятнадцать', 'девятнадцати'],
], 1);
const RU_TENS = new Map<string, number>([
    ['двадцать', 20], ['двадцати', 20], ['тридцать', 30], ['тридцати', 30], ['сорок', 40], ['сорока', 40],
    ['пятьдесят', 50], ['пятидесяти', 50],
]);
const RU_ORDINALS = new Map<string, number>();
[
    'перв', 'втор', 'трет', 'четверт', 'пят', 'шест', 'седьм', 'восьм', 'девят', 'десят', 'одиннадцат', 'двенадцат',
    'тринадцат', 'четырнадцат', 'пятнадцат', 'шестнадцат', 'семнадцат', 'восемнадцат', 'девятнадцат',
].forEach((stem, index) => {
    const endings = stem === 'трет' ? ['ьего', 'ье', 'ий', 'ья', 'ью', 'ьему'] : ['ого', 'ое', 'ой', 'ый', 'ая', 'ую', 'ому'];
    endings.forEach((ending) => RU_ORDINALS.set(stem + ending, index + 1));
});
['двадцатого', 'двадцатое', 'двадцатый'].forEach((word) => RU_ORDINALS.set(word, 20));
['тридцатого', 'тридцатое', 'тридцатый'].forEach((word) => RU_ORDINALS.set(word, 30));
const EN_UNITS = toMap(
    'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
        .split(' ').map((word) => [word]),
    1,
);
const EN_TENS = new Map<string, number>([['twenty', 20], ['thirty', 30], ['forty', 40], ['fifty', 50]]);
const EN_ORDINALS = toMap(
    'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth'
        .split(' ').map((word) => [word]),
    1,
);
EN_ORDINALS.set('twentieth', 20);
EN_ORDINALS.set('thirtieth', 30);

/** "двадцать пятого" → "␁25-го", "twenty-five" → "␁25"; tens join units below ten. */
const replaceNumberWords = (
    text: string, letters: string, words: Map<string, number>, tens: Map<string, number>, format: (n: number) => string,
): string => {
    const alternation = (keys: Iterable<string>) => Array.from(keys).sort((a, b) => b.length - a.length).join('|');
    const pattern = new RegExp(`(^|[^${letters}])(?:(${alternation(tens.keys())})[\\s-]+)?(${alternation(words.keys())})(?![${letters}])`, 'g');
    return text.replace(pattern, (_all, before: string, tensWord: string | undefined, word: string) => {
        const value = words.get(word) as number;
        if (!tensWord) return before + format(value);
        const tensValue = tens.get(tensWord) as number;
        return value < 10 ? before + format(tensValue + value) : `${before}${SPOKEN}${tensValue} ${format(value)}`;
    });
};

const clockToken = (hour: number, minute: number): string => `${CLOCK}${hour}:${pad(minute)}`;
const previousHour = (hour: number): number => (hour === 1 ? 12 : hour - 1);

/**
 * Voice notes spell numbers out: "в пять вечера", "второго января", "at
 * eleven thirty", "через два часа". Rewrites them to digits so the checks
 * below see "в 5 вечера", "2-го января", "at ␂11:30", "через 2 часа".
 */
const spokenNumbersToDigits = (text: string): string => {
    const ru = 'а-я';
    const en = 'a-z';
    let result = text
        // "полшестого" → "пол шестого"
        .replace(/(^|[^а-я])пол(?=(?:перв|втор|трет|четверт|пят|шест|седьм|восьм|девят|десят|одиннадцат|двенадцат)[а-я]+)/g, '$1пол ')
        // "в час дня" is one o'clock; "через час" stays a duration.
        .replace(/(^|[^а-я])(в|к|до|около|после|с)\s+час(?![а-я])/g, `$1$2 ${SPOKEN}1`);
    result = replaceNumberWords(result, ru, RU_ORDINALS, RU_TENS, (n) => `${SPOKEN}${n}-го`);
    result = replaceNumberWords(result, ru, new Map([...RU_UNITS, ...RU_TENS]), RU_TENS, (n) => `${SPOKEN}${n}`);
    result = replaceNumberWords(result, en, EN_ORDINALS, EN_TENS, (n) => `${SPOKEN}${n}th`);
    result = replaceNumberWords(result, en, new Map([...EN_UNITS, ...EN_TENS]), EN_TENS, (n) => `${SPOKEN}${n}`);
    return result
        // "eleven thirty", "девять сорок пять"
        .replace(new RegExp(`${SPOKEN}(\\d{1,2})[\\s-]+${SPOKEN}(\\d{2})(?![\\d-]|th)`, 'g'), (all, h: string, m: string) =>
            Number(h) >= 1 && Number(h) <= 12 && Number(m) >= 10 && Number(m) <= 59 ? clockToken(Number(h), Number(m)) : all)
        // "half past five", "quarter to six"
        .replace(new RegExp(`(^|[^a-z])(?:(half)|(?:a\\s+)?quarter)\\s+(past|after|to|till)\\s+${SPOKEN}?(\\d{1,2})(?![\\d:])`, 'g'),
            (all, before: string, half: string | undefined, direction: string, h: string) => {
                const hour = Number(h);
                if (hour < 1 || hour > 12) return all;
                if (direction === 'past' || direction === 'after') return before + clockToken(hour, half ? 30 : 15);
                return half ? all : before + clockToken(previousHour(hour), 45);
            })
        // "пол шестого", "в половине шестого"
        .replace(new RegExp(`(^|[^а-я])(?:пол|половин[аеуы])[\\s-]*${SPOKEN}(\\d{1,2})-го`, 'g'), (all, before: string, h: string) =>
            Number(h) >= 1 && Number(h) <= 12 ? before + clockToken(previousHour(Number(h)), 30) : all)
        // "без четверти шесть", "без десяти пять"
        .replace(new RegExp(`(^|[^а-я])без\\s+(?:(четверти)|${SPOKEN}(\\d{1,2}))\\s+${SPOKEN}?(\\d{1,2})(?![\\d:])`, 'g'),
            (all, before: string, quarter: string | undefined, m: string | undefined, h: string) => {
                const minutes = quarter ? 15 : Number(m);
                const hour = Number(h);
                return hour >= 1 && hour <= 12 && minutes >= 1 && minutes <= 30 ? before + clockToken(previousHour(hour), 60 - minutes) : all;
            })
        .replace(new RegExp(SPOKEN, 'g'), '');
};

const normalizedSource = (source: string): string =>
    spokenNumbersToDigits(source.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[’]/g, "'"));

const shiftDays = (from: Date, days: number): string =>
    localDateString(new Date(from.getFullYear(), from.getMonth(), from.getDate() + days));

// "через 2 часа", "через неделю", "in 3 days", "in half an hour".
// Each run of spaces belongs to one \s only: "через" + many spaces must not backtrack quadratically.
const RU_RELATIVE = /через\s+(?:(\d{1,3})\s*)?(?:(полтора|полторы|пол)\s*)?(минут[уы]?|мин|час(?:а|ов)?|сут(?:ки|ок)|дн(?:я|ей)|день|недел[юиь]|месяц(?:а|ев)?)(?![а-я])/g;
const EN_RELATIVE = /\bin\s+(?:(\d{1,3}|an?)\s+|(half)\s+an?\s+)?(minutes?|mins?|hours?|days?|weeks?|months?)\b/g;

interface RelativeOffsets { minutes: number[]; days: number[]; months: number[] }

const relativeOffsets = (text: string): RelativeOffsets => {
    const offsets: RelativeOffsets = { minutes: [], days: [], months: [] };
    const add = (count: number, unit: string) => {
        if (/^(?:мин|min)/.test(unit)) offsets.minutes.push(count);
        else if (/^(?:час|hour)/.test(unit)) offsets.minutes.push(count * 60);
        else if (/^(?:сут|дн|день|day)/.test(unit)) offsets.days.push(count);
        else if (/^(?:недел|week)/.test(unit)) offsets.days.push(count * 7);
        else if (/^(?:месяц|month)/.test(unit)) offsets.months.push(count);
    };
    for (const match of text.matchAll(RU_RELATIVE)) {
        const fraction = match[2] === 'пол' ? 0.5 : match[2] ? 1.5 : 1;
        if (fraction !== 1 && !match[3].startsWith('час')) continue;
        add((match[1] ? Number(match[1]) : 1) * fraction, match[3]);
    }
    for (const match of text.matchAll(EN_RELATIVE)) {
        if (match[2] && !match[3].startsWith('hour')) continue;
        const count = match[2] ? 0.5 : match[1] && /\d/.test(match[1]) ? Number(match[1]) : match[1] ? 1 : null;
        // "in days", "in hours" say no amount.
        if (count !== null) add(count, match[3]);
    }
    return offsets;
};

/** "через 2 часа" means now + 2 h; the model rounds, so ±15 minutes. */
const RELATIVE_TIME_SLACK_MS = 15 * 60 * 1000;

// "last weekend", "в прошлую пятницу" name a day that has passed, not a deadline.
const PAST_PERIOD = new RegExp(
    '\\b(?:last|past|previous)\\s+(?:weekend|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\b'
    + '|(?:^|[^а-я])(?:прошл|позапрошл)[а-я]*\\s+(?:выходн[а-я]*|недел[а-я]*|понедельник[а-я]*|вторник[а-я]*|сред[а-я]*|четверг[а-я]*|пятниц[а-я]*|суббот[а-я]*|воскресень[а-я]*)',
    'g',
);

const dateOccursInSource = (date: string, source: string, now: Date, time: string | null = null): boolean => {
    const text = normalizedSource(source).replace(PAST_PERIOD, ' ');
    if (text.includes(date)) return true;
    for (const match of text.matchAll(/\b(\d{1,2})([./])(\d{1,2})[./](\d{4})\b/g)) {
        if (`${match[4]}-${pad(Number(match[3]))}-${pad(Number(match[1]))}` === date) return true;
        // "1/2/2027" is January 2 in US notes.
        if (match[2] === '/' && `${match[4]}-${pad(Number(match[1]))}-${pad(Number(match[3]))}` === date) return true;
    }
    if (monthNameDates(text, now).includes(date)) return true;
    const addDays = (days: number): string => shiftDays(now, days);
    const relative: Array<[number, RegExp]> = [
        [2, /\bday after tomorrow\b|послезавтра|übermorgen|pasado mañana|après-demain|depois de amanhã|بعد غد|明後日|后天/],
        [1, /\btomorrow\b|(?:^|[^а-я])завтра(?:шн[а-я]*)?(?![а-я])|\bmorgen\b|\bmañana\b|\bdemain\b|\bamanhã\b|غدًا|غدا|明日|明天/],
        [0, /\btoday\b|\btonight\b|\bthis (?:morning|afternoon|evening)\b|сегодня|\bheute\b|\bhoy\b|\baujourd'hui\b|\bhoje\b|اليوم|今日|今天/],
    ];
    // Remove the longer phrase before looking for its shorter "tomorrow" part.
    let remainder = text;
    for (const [days, pattern] of relative) {
        if (pattern.test(remainder)) {
            if (addDays(days) === date) return true;
            remainder = remainder.replace(new RegExp(pattern.source, 'g'), ' ');
        }
    }
    // "в полночь" / "at midnight" is 00:00 of the next day: a 00:00 deadline is
    // said either for tomorrow or for the day after a date the note names.
    if (time === '00:00' && sourceTimes(text).has(0)) {
        if (date === addDays(1)) return true;
        const dayBefore = shiftDays(new Date(`${date}T12:00:00`), -1);
        if (dateOccursInSource(dayBefore, source, now)) return true;
    }
    if (rangeDates(text, now).has(date)) return true;
    const offsets = relativeOffsets(text);
    if (offsets.days.some((days) => addDays(days) === date)) return true;
    if (offsets.months.some((months) => {
        // Jan 31 + 1 month is Feb 28, not Mar 3.
        const lastDay = new Date(now.getFullYear(), now.getMonth() + months + 1, 0).getDate();
        return localDateString(new Date(now.getFullYear(), now.getMonth() + months, Math.min(now.getDate(), lastDay))) === date;
    })) return true;
    if (offsets.minutes.some((minutes) => {
        const target = now.getTime() + minutes * 60 * 1000;
        return [target - RELATIVE_TIME_SLACK_MS, target, target + RELATIVE_TIME_SLACK_MS]
            .some((moment) => localDateString(new Date(moment)) === date);
    })) return true;
    const weekdays = [
        /\bsunday\b|воскресень[еяю]|\bsonntag\b|\bdomingo\b|\bdimanche\b|الأحد|रविवार|日曜日|(?:周|星期)日|(?:周|星期)天/,
        /\bmonday\b|понедельник|\bmontag\b|\blunes\b|\blundi\b|\bsegunda-feira\b|الاثنين|सोमवार|月曜日|(?:周|星期)一/,
        /\btuesday\b|вторник|\bdienstag\b|\bmartes\b|\bmardi\b|\bterça-feira\b|الثلاثاء|मंगलवार|火曜日|(?:周|星期)二/,
        /\bwednesday\b|сред[ауеы]|\bmittwoch\b|\bmiércoles\b|\bmercredi\b|\bquarta-feira\b|الأربعاء|बुधवार|水曜日|(?:周|星期)三/,
        /\bthursday\b|четверг|\bdonnerstag\b|\bjueves\b|\bjeudi\b|\bquinta-feira\b|الخميس|गुरुवार|木曜日|(?:周|星期)四/,
        /\bfriday\b|пятниц[ауеы]|\bfreitag\b|\bviernes\b|\bvendredi\b|\bsexta-feira\b|الجمعة|शुक्रवार|金曜日|(?:周|星期)五/,
        /\bsaturday\b|суббот[ауеы]|\bsamstag\b|\bsábado\b|\bsamedi\b|السبت|शनिवार|土曜日|(?:周|星期)六/,
    ];
    return weekdays.some((pattern, day) => pattern.test(text) && addDays((day - now.getDay() + 7) % 7 || 7) === date);
};

/**
 * Dates covered by vague periods (weeks run Monday to Sunday):
 * "next week" / "на следующей неделе" — any day of next week;
 * "this week" / "до конца недели" / "end of the week" — today to Sunday;
 * "в течение недели" / "within a week" — the next seven days;
 * "this weekend" / "в выходные" — the coming Saturday and Sunday (on a Sunday
 * also the next weekend); "next weekend" — also the weekend after.
 */
const rangeDates = (text: string, now: Date): Set<string> => {
    const dates = new Set<string>();
    const span = (from: number, to: number) => { for (let day = from; day <= to; day++) dates.add(shiftDays(now, day)); };
    const toSunday = (7 - now.getDay()) % 7;
    if (/\bnext week\b|следующ[а-я]*\s+недел/.test(text)) span(toSunday + 1, toSunday + 7);
    if (/\bthis week\b|\bend of (?:the |this )?week\b|(?:до|к)\s+конц[ау]\s+(?:этой\s+)?недели|на\s+этой\s+неделе|(?:^|[^а-я])на\s+неделе(?![а-я])/.test(text)) span(0, toSunday);
    if (/\bwithin (?:a|the|one|1) week\b|в\s+течение\s+(?:1\s+)?недели/.test(text)) span(0, 7);
    const nextWeekend = /\bnext weekend\b|следующ[а-я]*\s+выходн/.test(text);
    if (nextWeekend || /\bweekend\b|выходн(?:ые|ых|ым)(?![а-я])/.test(text)) {
        if (toSunday > 0) span(toSunday - 1, toSunday);
        else span(0, 0);
        if (toSunday === 0 || nextWeekend) span(toSunday + 6, toSunday + 7);
    }
    return dates;
};

const MONTHS: RegExp[] = [
    /^(?:jan(?:uary)?|январ[яь])$/, /^(?:feb(?:ruary)?|феврал[яь])$/, /^(?:mar(?:ch)?|марта?)$/,
    /^(?:apr(?:il)?|апрел[яь])$/, /^(?:may|ма[яй])$/, /^(?:june?|июн[яь])$/, /^(?:july?|июл[яь])$/,
    /^(?:aug(?:ust)?|августа?)$/, /^(?:sep(?:t|tember)?|сентябр[яь])$/, /^(?:oct(?:ober)?|октябр[яь])$/,
    /^(?:nov(?:ember)?|ноябр[яь])$/, /^(?:dec(?:ember)?|декабр[яь])$/,
];
const MONTH_WORD = '([a-z]+|[а-я]+)';
const DAY = '(\\d{1,2})(?:st|nd|rd|th|-?(?:го|е|ое))?';
const YEAR = '(?:,?\\s+(\\d{4}))?';

/** "December 31", "31 декабря", "31st of December 2027": a year-less date is the next one from today. */
const monthNameDates = (text: string, now: Date): string[] => {
    const today = localDateString(now);
    const dates: string[] = [];
    const add = (dayText: string, monthText: string, yearText?: string) => {
        const month = MONTHS.findIndex((pattern) => pattern.test(monthText));
        const day = Number(dayText);
        if (month < 0 || day < 1 || day > 31) return;
        const at = (year: number) => `${year}-${pad(month + 1)}-${pad(day)}`;
        if (yearText) dates.push(at(Number(yearText)));
        else dates.push(at(now.getFullYear()) >= today ? at(now.getFullYear()) : at(now.getFullYear() + 1));
    };
    for (const match of text.matchAll(new RegExp(`(?:^|[^\\d])${DAY}\\s+(?:of\\s+)?${MONTH_WORD}\\.?${YEAR}`, 'g'))) add(match[1], match[2], match[3]);
    for (const match of text.matchAll(new RegExp(`(?:^|[^a-z])([a-z]+)\\.?\\s+(?:the\\s+)?${DAY}(?!\\d|:)${YEAR}`, 'g'))) add(match[2], match[1], match[3]);
    return dates;
};

// A bare hour counts only right after "at"/"в"/"к"/"до"…: "в 8", "at 9".
const TIME_PREPOSITION = /(?:^|[^a-zа-я])(?:at|by|around|until|till|before|after|from|в|во|к|ко|до|около|после|с|со)\s+$/;
// …and only when no counted noun follows it ("в 2 магазина", "к 5 числу").
// "or"/"или" is left out: "by one or two" names no single time. English
// imperatives are listed ("at 8 call the dentist"); "books" is not "book".
const BARE_HOUR_FOLLOW = /^(?:\s*(?:$|[.,;!?)\n])|\s+(?:and|then|to|on|tomorrow|today|tonight|sharp|this|next|in|и|а|но|потом|затем|завтра|сегодня|утром|вечером|ночью|днем|по|call|phone|ring|text|email|buy|pay|send|meet|book|pick|take|bring|get|go|visit|check|finish|submit|start|leave|order|ask|remind|see|write)(?![a-zа-я'])|\s+[а-я]+(?:ть|ться|ти|тись|чь)(?![а-я]))/;
const EVENING_CONTEXT = /tonight|evening|afternoon|вечер|ночью|днем/;
const MORNING_CONTEXT = /morning|(?:^|[^а-я])утр/;
// Morning/evening words count only in the hour's own clause: in "завтра в 9
// позвонить врачу, а вечером купить хлеб" the evening is for the bread.
const CLAUSE_BREAK = /[.;!?\n]|,?\s+(?:а|но|потом|затем|but|then)\s|,\s*(?:и|and)\s/g;
const clauseAround = (text: string, at: number, end: number): string => {
    const start = Math.max(0, at - 30);
    let from = start;
    let to = Math.min(text.length, end + 30);
    for (const brk of text.slice(start, at).matchAll(CLAUSE_BREAK)) from = start + (brk.index as number) + brk[0].length;
    const after = text.slice(end, to).match(new RegExp(CLAUSE_BREAK.source));
    if (after) to = end + (after.index as number);
    return text.slice(from, to);
};

/**
 * Times said in the source, as minutes since midnight: "15:00", "17.30",
 * "3:30 pm", "3 pm", "5 вечера", "в 9 часов", "10 o'clock", "at 9" (9:00 or
 * 21:00), "tonight at 8" (20:00), "half past five", "noon"/"полдень",
 * "midnight"/"полночь". Expects normalizedSource text.
 */
const sourceTimes = (normalized: string): Set<number> => {
    // "через 3 дня" / "in 2 hours" are durations, not "3 pm" / "2 o'clock".
    const text = normalized.replace(RU_RELATIVE, ' ').replace(EN_RELATIVE, ' ');
    const times = new Set<number>();
    const pattern = new RegExp(`(^|[^\\d.:${CLOCK}])(${CLOCK}?)(\\d{1,2})(?:[:.]([0-5]\\d))?(?![\\d:]|\\.\\d)\\s*(a\\.?\\s?m\\b\\.?|p\\.?\\s?m\\b\\.?|утра|дня|вечера|ночи|o'?clock|час(?:а|ов|ам)?(?![а-я]))?`, 'g');
    for (const match of text.matchAll(pattern)) {
        const hour = Number(match[3]);
        const minute = Number(match[4] || 0);
        const marker = (match[5] || '').replace(/[.\s]/g, '');
        const at = (match.index as number) + match[1].length + match[2].length;
        const end = at + match[3].length + (match[4] ? 3 : 0);
        const preposition = TIME_PREPOSITION.test(text.slice(Math.max(0, at - 12), at));
        if (hour > 23) continue;
        const add = (h: number) => times.add(h * 60 + minute);
        if (!marker) {
            const clock = match[2] === CLOCK;
            // "9:50" is a time; "за 9.50" is a price and "в 9.05" may be
            // May 9: a dot counts only after "в"/"at" and when it cannot be
            // a month.
            if (match[4] && text[at + match[3].length] === '.' && (!preposition || minute <= 12)) continue;
            if (clock || (preposition && BARE_HOUR_FOLLOW.test(text.slice(end)))) {
                // "at 9", "в пять тридцать": morning or evening unless the
                // words around say which.
                if (hour > 12 || hour === 0) { add(hour); continue; }
                const around = clauseAround(text, at, end);
                const evening = EVENING_CONTEXT.test(around);
                const morning = MORNING_CONTEXT.test(around);
                if (hour === 12) {
                    add(12);
                    if (evening && !morning) add(0);
                    continue;
                }
                if (!evening || morning) add(hour);
                if (!morning || evening) add(hour + 12);
            } else if (match[4]) {
                add(hour);
            }
            continue;
        }
        // "2 часа", "3 дня", "3 ночи" are amounts unless a preposition makes
        // them a time: "в 9 часов", "в 3 дня", "до 3 ночи".
        if ((marker === 'дня' || marker === 'ночи' || marker.startsWith('час')) && !preposition) continue;
        // "3 am I right?" — "am" the verb, not a.m.
        if (match[5] === 'am' && /^\s+i\b/.test(text.slice((match.index as number) + match[0].length))) continue;
        if (hour > 12 || hour === 0) {
            // "17:30 вечера": already 24-hour.
            add(hour);
        } else if (marker === 'am') {
            add(hour % 12);
        } else if (marker === 'pm' || marker === 'вечера') {
            add(hour % 12 + 12);
        } else if (marker === 'дня') {
            add(hour === 12 || hour >= 7 ? hour : hour + 12);
        } else if (marker === 'ночи') {
            add(hour === 12 ? 0 : hour >= 6 ? hour + 12 : hour);
        } else if (marker === 'утра') {
            add(hour === 12 ? 0 : hour);
        } else {
            // "в 9 часов", "10 o'clock": morning or evening; "в 12 часов" is
            // noon (midnight is said as "полночь" or "12 ночи").
            if (hour === 12) add(12);
            else {
                add(hour);
                add(hour + 12);
            }
        }
    }
    // "полдень", "до полудня"; not "полдня" (half a day), "полдник" or
    // "после полудня" (the afternoon).
    if (/\bnoon\b|\bmidday\b|(?:^|[^а-я])полдень(?![а-я])|(?:^|[^а-я])(?:до|к|около)\s+полудн[яю](?![а-я])/.test(text)) times.add(12 * 60);
    if (/\bmidnight\b|полноч/.test(text)) times.add(0);
    return times;
};

const timeOccursInSource = (date: string, time: string, source: string, now: Date): boolean => {
    const [hour, minute] = time.split(':').map(Number);
    const text = normalizedSource(source);
    if (sourceTimes(text).has(hour * 60 + minute)) return true;
    const [year, month, day] = date.split('-').map(Number);
    const moment = new Date(year, month - 1, day, hour, minute).getTime();
    return relativeOffsets(text).minutes.some((minutes) =>
        Math.abs(moment - (now.getTime() + minutes * 60 * 1000)) <= RELATIVE_TIME_SLACK_MS);
};

/** Checklist items already in the note, normalized for comparison. Both word
 * orders of a "title — due" line are kept: the agent writes the due date first
 * ("Tomorrow 9:00 — call Anna"), the Find-tasks button writes it last
 * ("Call Anna — Fri, Nov 27"). */
export const checklistTitlesFromMarkdown = (markdown: string): string[] => {
    const titles: string[] = [];
    for (const line of (markdown || '').split('\n')) {
        const match = line.match(/^\s*[-*+]\s+\[[ xX]\]\s+(.+)$/);
        if (!match) continue;
        titles.push(normalizeTitle(match[1]));
        for (const part of match[1].split(/\s+—\s+/)) {
            const title = normalizeTitle(part);
            if (title) titles.push(title);
        }
    }
    return titles;
};

/**
 * A task counts as already in the note when one existing checklist item covers
 * every word of the task's title — the model shortens or reorders ("Tomorrow
 * 9:00 — call Anna about the contract" in the note vs "Call Anna about the
 * contract" from extraction). A single-word title needs an exact item match:
 * "Book" must not count as "Book hotel", that is a different task.
 */
export const isTaskInNote = (task: Pick<ExtractedTask, 'title'>, existing: string[] | Set<string>): boolean => {
    const taskWords = new Set(wordsOf(task.title).map(stem));
    if (!taskWords.size) return false;
    const exact = normalizeTitle(task.title);
    for (const entry of existing) {
        if (entry === exact) return true;
        if (taskWords.size < 2) continue;
        const entryWords = new Set(wordsOf(entry).map(stem));
        let covered = true;
        for (const word of taskWords) {
            if (!entryWords.has(word)) { covered = false; break; }
        }
        if (covered) return true;
    }
    return false;
};

export const tasksToChecklistMarkdown = (
    tasks: ExtractedTask[],
    formatDue: (task: ExtractedTask) => string = (task) => [task.date, task.time].filter(Boolean).join(' '),
): string => tasks
    .map((task) => {
        const due = task.date ? formatDue(task) : '';
        const title = task.title.replace(/\s+/g, ' ');
        return `- [ ] ${due ? `${title} — ${due}` : title}`;
    })
    .join('\n');

/**
 * Event times for the system calendar editor, which lets the user adjust them:
 * a time gives a one-hour event, a date alone an all-day event, and no date
 * proposes tomorrow at 9:00.
 */
export const taskToCalendarEvent = (task: ExtractedTask, now: Date = new Date()): TaskCalendarEvent => {
    const dateMatch = task.date ? task.date.match(DATE_REGEX) : null;
    if (dateMatch) {
        const [year, month, day] = [Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3])];
        const timeMatch = task.time ? task.time.match(TIME_REGEX) : null;
        if (timeMatch) {
            const startDate = new Date(year, month, day, Number(timeMatch[1]), Number(timeMatch[2]));
            return { title: task.title, startDate, endDate: new Date(startDate.getTime() + 60 * 60 * 1000), allDay: false };
        }
        return { title: task.title, startDate: new Date(year, month, day), endDate: new Date(year, month, day + 1), allDay: true };
    }
    const startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0);
    return { title: task.title, startDate, endDate: new Date(startDate.getTime() + 60 * 60 * 1000), allDay: false };
};

const compactDate = (date: Date): string => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
const compactDateTime = (date: Date): string => `${compactDate(date)}T${pad(date.getHours())}${pad(date.getMinutes())}00`;

/** Web fallback when the native calendar editor is unavailable (floating local times). */
export const googleCalendarUrl = (event: TaskCalendarEvent, details = ''): string => {
    const dates = event.allDay
        ? `${compactDate(event.startDate)}/${compactDate(event.endDate)}`
        : `${compactDateTime(event.startDate)}/${compactDateTime(event.endDate)}`;
    const params = [`action=TEMPLATE`, `text=${encodeURIComponent(event.title)}`, `dates=${dates}`];
    if (details) params.push(`details=${encodeURIComponent(details)}`);
    return `https://calendar.google.com/calendar/render?${params.join('&')}`;
};
