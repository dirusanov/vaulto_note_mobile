/**
 * How dictated text goes into a note's text: shared by the note screen and the
 * background worker that transcribes pending recordings.
 */
import { appendPlainTextSnippetToRichContent } from './richContent';
import { appendAboveTagLine } from './tags';

// Text dictated or added by the agent after the AI wrote the note's tags goes
// above that tag line, so the tags stay last.
export const appendSnippetToContent = (base: string, snippet: string): string =>
    appendAboveTagLine(base, (body) => appendPlainTextSnippetToRichContent(body, snippet));

export const TODO_LIST_LINE_REGEX = /^\s*[-*]\s*\[(?:[ xX])?\]\s+/m;

export const stripListMarker = (value: string): string =>
    value
        .replace(/^\s*[-*]\s+/, '')
        .replace(/^\s*\d+[\.\)]\s+/, '')
        .trim();

export const extractListLikeItems = (text: string): string[] => {
    const trimmed = (text || '').trim();
    if (!trimmed) return [];

    if (trimmed.includes('\n')) {
        return trimmed
            .split('\n')
            .map(stripListMarker)
            .filter(Boolean);
    }

    if (trimmed.includes(';')) {
        return trimmed
            .split(';')
            .map(stripListMarker)
            .filter(Boolean);
    }

    if (trimmed.includes(',')) {
        const commaItems = trimmed
            .split(',')
            .map(stripListMarker)
            .filter(Boolean);

        // Commas are common in normal dictation. Treat as list only for compact multi-item phrases.
        const isCompactCommaList =
            commaItems.length >= 3 &&
            commaItems.every((item) => item.length <= 32 && !/[.!?]/.test(item));

        if (isCompactCommaList) {
            return commaItems;
        }
    }

    return [];
};

export const looksLikeListDictation = (text: string): boolean => {
    const trimmed = (text || '').trim();
    if (!trimmed) return false;
    if (/^\s*[-*]\s+/.test(trimmed) || /^\s*\d+[\.\)]\s+/.test(trimmed)) return true;
    const items = extractListLikeItems(trimmed);
    return items.length >= 2;
};

export const appendDictationToTodoContent = (base: string, dictatedText: string): string => {
    const normalizedBase = (base || '').trimEnd();
    const normalizedDictation = (dictatedText || '').trim();
    if (!normalizedDictation) return normalizedBase;

    if (looksLikeListDictation(normalizedDictation)) {
        const items = extractListLikeItems(normalizedDictation);
        const checklist = (items.length > 0 ? items : [normalizedDictation]).map((item) => `- [ ] ${item}`);
        return appendSnippetToContent(normalizedBase, checklist.join('\n'));
    }

    return appendSnippetToContent(normalizedBase, normalizedDictation);
};

/** A version that is a checklist: dictation goes in as new items. */
export const isTodoVariantContent = (baseContent: string, optionId?: string | null): boolean =>
    TODO_LIST_LINE_REGEX.test(baseContent || '')
    || /data-type=(["'])taskItem\1/i.test(baseContent || '')
    || optionId === 'agent_todo';

/** The variant's text with `dictatedText` added, as a recording would add it. */
export const buildDictationInsert = (
    variantId: string, baseContent: string, dictatedText: string, optionId?: string | null,
): string => {
    const normalizedText = dictatedText.trim();
    if (!normalizedText) return baseContent;
    if (variantId !== 'original' && isTodoVariantContent(baseContent, optionId)) {
        return appendDictationToTodoContent(baseContent, normalizedText);
    }
    return appendSnippetToContent(baseContent, normalizedText);
};
