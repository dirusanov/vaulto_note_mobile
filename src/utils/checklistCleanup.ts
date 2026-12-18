/**
 * Tidies a checklist or list an AI model built (Improve → Checklist, the voice
 * agent's "make a list"). Models repeat items and add ones the note never had:
 * "buy milk" came back as "milk, milk, dairy" (Reddit review, 2026-12-18).
 *
 * - Repeated items (same words up to case, punctuation, articles and simple
 *   plural/case endings, en and ru) are kept once, in their first place; a
 *   ticked copy keeps the tick.
 * - Empty items go.
 * - For a list made from the note ('fromText'), an item none of whose meaningful
 *   words occurs in the source is dropped, unless that would empty the list or
 *   the item is ticked. A plan the user asked the AI to make up ('plan') keeps
 *   its new items.
 */

export type ChecklistCleanupMode = 'fromText' | 'plan';

const LIST_ITEM = /^(\s*)([-*+•]|\d+[.)])(?:[ \t]+(\[[ xX]?\]))?(?:[ \t]+(.*))?$/;

/** Words that never make two items different or an item grounded. */
const ARTICLES = new Set(['a', 'an', 'the', 'some']);

/**
 * Words that say nothing about what the item is: function words and generic
 * task verbs. "buy dairy" is not grounded by the "buy" of "buy milk".
 */
const FILLER = new Set([
    ...ARTICLES,
    'of', 'for', 'to', 'and', 'or', 'in', 'on', 'at', 'with', 'from', 'by', 'my', 'our', 'your', 'more', 'other',
    'buy', 'get', 'pick', 'up', 'grab', 'make', 'do', 'take', 'need', 'add',
    'и', 'или', 'в', 'во', 'на', 'с', 'со', 'к', 'ко', 'для', 'по', 'из', 'от', 'за', 'у', 'о', 'об', 'еще', 'ещё',
    'купить', 'взять', 'сделать', 'нужно', 'надо', 'добавить', 'забрать',
]);

const RU_ENDINGS = [
    'ями', 'ами', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими',
    'ой', 'ей', 'ом', 'ем', 'ам', 'ям', 'ах', 'ях', 'ов', 'ев', 'ые', 'ие', 'ый', 'ий', 'ая', 'яя', 'ое', 'ее', 'ую', 'юю',
    'а', 'я', 'ы', 'и', 'у', 'ю', 'е', 'о', 'ь', 'й',
];

/** A crude stem: enough to match "Milk"/"milks" and "молоко"/"молока". */
export const stemWord = (word: string): string => {
    const w = word.toLowerCase().replace(/ё/g, 'е');
    if (/[а-я]/.test(w)) {
        for (const ending of RU_ENDINGS) {
            if (w.endsWith(ending) && w.length - ending.length >= 3) return w.slice(0, -ending.length);
        }
        return w;
    }
    if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
    if (w.length > 4 && /(?:s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
    return w;
};

const words = (text: string): string[] =>
    (text.toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]+/gu) ?? []);

/** Key under which two items count as the same: "Milk." = "milk" = "the milks". */
export const checklistItemKey = (text: string): string =>
    words(text).filter((w) => !ARTICLES.has(w)).map(stemWord).join(' ');

const meaningfulStems = (text: string): string[] => {
    const all = words(text);
    const meaningful = all.filter((w) => !FILLER.has(w));
    return (meaningful.length > 0 ? meaningful : all).map(stemWord);
};

/** Whether at least one meaningful word of the item occurs in the source, in some simple form. */
export const isItemGrounded = (item: string, sourceStems: Set<string>): boolean => {
    const stems = meaningfulStems(item);
    if (stems.length === 0) return true;
    return stems.some((stem) => sourceStems.has(stem));
};

export const sourceStemSet = (source: string): Set<string> => new Set(words(source).map(stemWord));

interface ParsedItem {
    index: number;
    indent: number;
    parent: number;
    block: number;
    checked: boolean;
    hasBox: boolean;
    text: string;
}

/**
 * Cleans the list items of a Markdown answer; headings and other lines stay as
 * they are. Items are compared within one list (lines between two headings or
 * paragraphs) and among siblings of the same parent.
 */
export const cleanChecklistMarkdown = (
    markdown: string,
    options: { mode: ChecklistCleanupMode; source?: string },
): string => {
    if (!markdown) return markdown;
    const lines = markdown.split('\n');
    const keep = lines.map(() => true);
    const items: ParsedItem[] = [];
    const stack: ParsedItem[] = [];
    let block = 0;

    lines.forEach((line, index) => {
        const match = LIST_ITEM.exec(line);
        if (!match) {
            if (line.trim()) {
                block += 1;
                stack.length = 0;
            }
            return;
        }
        const indent = match[1].replace(/\t/g, '    ').length;
        while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
        const box = match[3];
        const item: ParsedItem = {
            index,
            indent,
            parent: stack.length ? stack[stack.length - 1].index : -1,
            block,
            checked: !!box && /x/i.test(box),
            hasBox: !!box,
            text: (match[4] ?? '').trim(),
        };
        items.push(item);
        stack.push(item);
    });

    // Empty items, then repeats.
    const firstByKey = new Map<string, ParsedItem>();
    const dropped = new Set<number>();
    for (const item of items) {
        const key = checklistItemKey(item.text);
        if (!key) {
            dropped.add(item.index);
            continue;
        }
        const scope = `${item.block}|${item.parent}|${item.indent}|${key}`;
        const first = firstByKey.get(scope);
        if (!first) {
            firstByKey.set(scope, item);
            continue;
        }
        if (item.checked && first.hasBox && !first.checked) {
            first.checked = true;
            lines[first.index] = lines[first.index].replace(/\[[ ]?\]/, '[x]');
        }
        dropped.add(item.index);
    }

    // Items the note never mentioned, only for a list made from the note.
    if (options.mode === 'fromText' && options.source && options.source.trim()) {
        const sourceStems = sourceStemSet(options.source);
        const remaining = items.filter((item) => !dropped.has(item.index));
        const invented = remaining.filter((item) => !item.checked && !isItemGrounded(item.text, sourceStems));
        if (invented.length > 0 && invented.length < remaining.length) {
            invented.forEach((item) => dropped.add(item.index));
        }
    }

    // A dropped item takes its sub-items with it.
    for (const item of items) {
        if (item.parent >= 0 && dropped.has(item.parent)) dropped.add(item.index);
    }
    dropped.forEach((index) => { keep[index] = false; });
    if (dropped.size === 0) return lines.join('\n');
    return lines.filter((_, index) => keep[index]).join('\n');
};

/**
 * The same cleanup for a plain array of items (the on-device agent's answer):
 * empty and repeated items go; ticks are not part of plain items.
 */
export const dedupeChecklistItems = (items: string[]): string[] => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of items) {
        const key = checklistItemKey(item);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        result.push(item);
    }
    return result;
};
