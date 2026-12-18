import { MEETING_SEGMENT_MS } from './AudioService';
import type { MeetingTranscriptionResult } from './meetingTranscription';
import { getMeetingPartial, saveMeetingPartial } from './meetingPartialStore';
import {
    assembleMeetingText,
    fillMeetingGaps,
    hasMeetingText,
    meetingGapLabel,
    meetingGapReason,
    meetingPartSpans,
    type MeetingGapLabel,
    type MeetingGapReason,
} from '../utils/meetingPartial';

/** What the note screen lends: words for markers and the writes to a version. */
export interface MeetingPartialNote {
    /** The marker line for missing parts, e.g. "[Part 3 (13:30–18:00) not transcribed — no cloud minutes]". */
    marker: (label: MeetingGapLabel, reason: MeetingGapReason) => string;
    /** Above text added at the end when its marker was edited away. */
    heading: (label: MeetingGapLabel) => string;
    /** A version that may have been deleted meanwhile falls back to the original. */
    resolveVariant: (variantId: string) => string;
    /** Appends text to a version (as dictation does). */
    append: (variantId: string, text: string) => Promise<boolean>;
    /** Rewrites a version from its committed text. */
    rewrite: (variantId: string, build: (committed: string) => string) => Promise<boolean>;
    toHtml: (markdown: string) => string;
    modelRequiredError?: string;
}

const NOMINAL_PART_SECONDS = MEETING_SEGMENT_MS / 1000;

const labeller = (result: MeetingTranscriptionResult, parts: MeetingTranscriptionResult['partial'], totalSeconds: number | undefined, note: MeetingPartialNote) => {
    const spans = meetingPartSpans((parts ?? []).map((part) => part?.timing.durationSeconds), NOMINAL_PART_SECONDS, totalSeconds);
    const reason = meetingGapReason(result.error, result.errorKind, note.modelRequiredError);
    return {
        markerFor: (from: number, to: number) => note.marker(meetingGapLabel(from, to, spans), reason),
        headingFor: (from: number, to: number) => note.heading(meetingGapLabel(from, to, spans)),
    };
};

/** Fills the markers put in earlier; returns false when nothing of this meeting is in the note yet. */
const fillInserted = async (
    recordingId: string, texts: (string | undefined)[], parts: MeetingTranscriptionResult['partial'],
    result: MeetingTranscriptionResult, totalSeconds: number | undefined, note: MeetingPartialNote,
): Promise<boolean> => {
    const state = await getMeetingPartial(recordingId);
    if (!state?.variantId) return false;
    const variantId = note.resolveVariant(state.variantId);
    const { markerFor, headingFor } = labeller(result, parts, totalSeconds, note);
    let outcome = { gaps: state.gaps, appended: [] as string[] };
    await note.rewrite(variantId, (committed) => {
        const filled = fillMeetingGaps(committed, state.gaps, texts, markerFor, note.toHtml, headingFor);
        outcome = filled;
        return filled.content;
    });
    for (const block of outcome.appended) await note.append(variantId, block);
    await saveMeetingPartial(recordingId, { ...state, parts: parts ?? state.parts, gaps: outcome.gaps, variantId });
    return true;
};

/**
 * Some parts failed. The parts that came back go into the note now, in order,
 * with a marker for each run of missing ones (or fill the markers of an earlier
 * attempt). The meeting stays in the retry queue; nothing here sends audio.
 * Returns whether the note got text.
 */
export async function applyMeetingPartial(
    recordingId: string, variantId: string, result: MeetingTranscriptionResult,
    totalSeconds: number | undefined, note: MeetingPartialNote,
): Promise<boolean> {
    const parts = result.partial;
    if (!parts) return false;
    const texts = parts.map((part) => (part ? part.text : undefined));
    if (await fillInserted(recordingId, texts, parts, result, totalSeconds, note)) return true;
    if (!hasMeetingText(texts)) return false;
    const { markerFor } = labeller(result, parts, totalSeconds, note);
    const { text, gaps } = assembleMeetingText(texts, markerFor);
    const target = note.resolveVariant(variantId);
    if (!(await note.append(target, text))) return false;
    await saveMeetingPartial(recordingId, { parts, gaps, variantId: target });
    return true;
}

/**
 * The meeting is complete. If part of it is already in the note, the missing
 * parts go where their markers are and `true` is returned: the caller must not
 * add the whole text again. `false`: insert it as usual.
 */
export async function completeMeetingPartial(
    recordingId: string, result: MeetingTranscriptionResult, totalSeconds: number | undefined, note: MeetingPartialNote,
): Promise<boolean> {
    const texts = result.partTexts;
    if (!result.success || !texts) return false;
    const parts = texts.map((text, index) => ({ text, timing: result.parts?.[index] ?? {} }));
    return fillInserted(recordingId, texts, parts, result, totalSeconds, note);
}
