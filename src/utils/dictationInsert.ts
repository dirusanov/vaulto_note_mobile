import { appendAboveTagLine } from './tags';
import { appendPlainTextSnippetToRichContent, stripAudioEmbedsFromRichContent } from './richContent';

// Text dictated or added by the agent after the AI wrote the note's tags goes
// above that tag line, so the tags stay last.
export const appendSnippetToContent = (base: string, snippet: string): string =>
    appendAboveTagLine(base, (body) => appendPlainTextSnippetToRichContent(body, snippet));

/**
 * A note's original text with a recording's words added at the end, as the
 * note's own plain-text retry writes it (NoteEditScreen applyPlainTextToVariant):
 * audio players are not kept in the stored text.
 */
export const contentWithDictation = (content: string, words: string): string => {
    const base = stripAudioEmbedsFromRichContent(content || '');
    const text = words.trim();
    return text ? stripAudioEmbedsFromRichContent(appendSnippetToContent(base, text)) : base;
};
