/**
 * What a finished recording does to the note at once, before any AI answers:
 * no model and no network, so the same on every phone and route (cloud, phone
 * model, guest, protected note, offline).
 *
 * - "Я купил помидоры" in a note with that checklist item ticks it;
 * - "Список покупок: молоко, хлеб, яйца" goes in as a checklist;
 * - anything else goes in cleaned: fillers out, marked self-corrections
 *   resolved, punctuation tidied (src/utils/dictationCleanup.ts).
 *
 * The cloud agent, when there is one, still looks at the recording afterwards
 * (requests, title, tags, a finer clean-up). The raw transcript stays with the
 * recording either way.
 */
import { cleanDictation, detectDictatedList, dictatedListToMarkdown, DictatedList } from './dictationCleanup';
import { resolvePureChecklistTick } from './checklistVoiceCommand';

export type InstantVoiceResult =
    | {
        kind: 'tick';
        /** The note with the named items ticked. */
        content: string;
    }
    | {
        kind: 'text';
        /** What goes into the note: cleaned text, or a list as markdown. */
        noteText: string;
        /** What the voice agent is given: the cleaned words, never markdown. */
        agentText: string;
        /** A dictated list found here; the agent must not make another of it. */
        list: DictatedList | null;
    };

export const instantVoicePass = (
    transcript: string,
    noteContent: string,
    options: {
        /** The "Clean up dictation" setting. Off: the words go in exactly as heard. */
        cleanup: boolean;
        /** Lists and ticks: not for "dictation only" (hold to dictate) or meetings. */
        structure: boolean;
    },
): InstantVoiceResult => {
    const raw = (transcript || '').trim();
    if (!options.cleanup || !raw) {
        return { kind: 'text', noteText: raw, agentText: raw, list: null };
    }
    if (options.structure) {
        const ticked = resolvePureChecklistTick(noteContent, raw);
        if (ticked !== null) return { kind: 'tick', content: ticked };
    }
    const cleaned = cleanDictation(raw);
    const list = options.structure ? detectDictatedList(cleaned) : null;
    return {
        kind: 'text',
        noteText: list ? dictatedListToMarkdown(list) : cleaned,
        agentText: cleaned,
        list,
    };
};
