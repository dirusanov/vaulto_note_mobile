import i18n from 'i18next';
import { inkRecognizer } from '../../modules/ink-input';
import { InkStroke } from './ink';
import { InkLine, groupIntoLines, inkSignature, joinRecognized, toRecognizerLine, RecognizedInk } from './handwriting';

// Glue between the drawing editor and the on-device recognizer: picks the
// model for the app's language, fetches it once, reads lines of writing.

/** ML Kit model tags for the app's languages. */
const MODEL_TAGS: Record<string, string> = {
    en: 'en-US', ru: 'ru', de: 'de-DE', es: 'es-ES', fr: 'fr-FR', pt: 'pt-BR',
    ja: 'ja', zh: 'zh-Hani-CN', hi: 'hi-IN', ar: 'ar',
};

export const recognitionAvailable = (): boolean => inkRecognizer !== null;

const modelTag = (): string => MODEL_TAGS[(i18n.language || 'en').split('-')[0]] || 'en-US';

let downloading: Promise<boolean> | null = null;

/**
 * True when the model for the app's language is on the device. Otherwise starts
 * fetching it (once, in the background) and returns false, or waits for it
 * when `wait` is set (the user asked to convert writing to text).
 */
export const ensureModel = async (wait = false): Promise<boolean> => {
    if (!inkRecognizer) return false;
    const tag = modelTag();
    try {
        const status = await inkRecognizer.inkModelStatus(tag);
        if (status === 'ready') return true;
        if (status === 'unsupported') return false;
        if (!downloading) {
            downloading = inkRecognizer.downloadInkModel(tag).catch(() => false).finally(() => {
                downloading = null;
            });
        }
        return wait ? await downloading : false;
    } catch {
        return false;
    }
};

/** Text of the given lines of writing, one recognized line per line. */
export const recognizeLines = async (strokes: InkStroke[], lines: InkLine[]): Promise<string> => {
    if (!inkRecognizer || !lines.length) return '';
    const read = await inkRecognizer.recognizeInk(modelTag(), lines.map((line) => toRecognizerLine(strokes, line)));
    return joinRecognized(read);
};

/**
 * What the whole drawing says, reusing `previous` when the writing is the
 * same. Null when nothing can be read now (no model yet, no recognizer).
 */
export const recognizeDrawing = async (strokes: InkStroke[], previous?: RecognizedInk): Promise<RecognizedInk | null> => {
    const sig = inkSignature(strokes);
    if (previous && previous.sig === sig) return previous;
    const lines = groupIntoLines(strokes);
    if (!lines.length) return { sig, text: '' };
    if (!(await ensureModel())) return null;
    try {
        return { sig, text: await recognizeLines(strokes, lines) };
    } catch {
        return null;
    }
};

/** What each line says (one entry per line, '' where nothing was read); [] without a recognizer. */
export const recognizeEachLine = async (strokes: InkStroke[], lines: InkLine[]): Promise<string[]> => {
    if (!inkRecognizer || !lines.length) return [];
    if (!(await ensureModel())) return [];
    try {
        const read = await inkRecognizer.recognizeInk(modelTag(), lines.map((line) => toRecognizerLine(strokes, line)));
        return lines.map((_line, index) => (typeof read[index] === 'string' ? read[index] : ''));
    } catch {
        return [];
    }
};
