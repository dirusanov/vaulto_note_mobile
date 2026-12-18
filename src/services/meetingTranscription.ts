import type { TranscriptionResult } from './TranscriptionService';

/** Timing of one meeting part, in that part's own clock (see phraseTiming.joinPartSegments). */
export interface MeetingPartTiming {
    segments?: TranscriptionResult['segments'];
    segmentsSource?: TranscriptionResult['segmentsSource'];
    durationSeconds?: number;
}

/** A part that came back with text (possibly empty: silence). Never sent again. */
export interface MeetingPartDone {
    text: string;
    timing: MeetingPartTiming;
}

export type MeetingTranscriptionResult = TranscriptionResult & {
    parts?: MeetingPartTiming[];
    /**
     * Set when some part failed: what every part has so far, in order (`null`:
     * not transcribed - failed, or not started after a failure). `text` stays
     * empty so callers that only know whole meetings treat it as not done.
     */
    partial?: (MeetingPartDone | null)[];
    /** On success: each part's own text, in order (empty for silence). */
    partTexts?: string[];
};

interface MeetingDependencies {
    exists: (uri: string) => Promise<boolean>;
    decrypt: (uri: string, prefix: string) => Promise<string>;
    remove: (uri: string) => Promise<void>;
    transcribe: (uri: string, key: string) => Promise<TranscriptionResult>;
    onPart: (part: number, total: number) => void;
    /**
     * Parts sent at once. Cloud requests are independent, so an hour-long meeting
     * (14 parts) no longer waits for each upload in turn; on-device speech has one
     * model and stays at 1. Default 1.
     */
    concurrency?: number;
    /** Parts transcribed by an earlier attempt: reused as they are, not uploaded (or billed) again. */
    known?: (MeetingPartDone | null | undefined)[];
    /** Each part as soon as it has text, so a crash or a later failure does not lose it. */
    onPartDone?: (index: number, part: MeetingPartDone) => void | Promise<void>;
}

type PartOutcome =
    | { ok: true; text: string; timing: MeetingPartTiming }
    | { ok: false; error: string; errorKind?: TranscriptionResult['errorKind'] };

/** Never acknowledge a partial meeting as a complete transcript. */
export async function transcribeMeetingParts(
    paths: string[], recordingId: string, encrypted: boolean, deps: MeetingDependencies,
): Promise<MeetingTranscriptionResult> {
    if (!paths.length) return { success: false, text: '', error: 'Recording segments unavailable' };
    const known = (index: number): MeetingPartDone | undefined => deps.known?.[index] ?? undefined;
    for (const [index, uri] of paths.entries()) {
        if (known(index)) continue;
        if (!(await deps.exists(uri))) return { success: false, text: '', error: 'Recording segment unavailable' };
    }

    const transcribePart = async (index: number): Promise<PartOutcome> => {
        let plaintext: string | undefined;
        try {
            const source = encrypted ? (plaintext = await deps.decrypt(paths[index], `transcription_${recordingId}_${index}`)) : paths[index];
            const result = await deps.transcribe(source, `${recordingId}:part:${index}`);
            if (!result.success) return { ok: false, error: result.error || 'Recording segment transcription failed', errorKind: result.errorKind };
            // A successfully recognised silent segment is complete. Continue to
            // later speech instead of retrying the whole meeting indefinitely.
            return {
                ok: true,
                text: result.text.trim(),
                timing: { segments: result.segments, segmentsSource: result.segmentsSource, durationSeconds: result.durationSeconds },
            };
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : 'Meeting transcription failed' };
        } finally {
            if (plaintext) await deps.remove(plaintext).catch(() => undefined);
        }
    };

    const outcomes: (PartOutcome | undefined)[] = paths.map((_, index) => {
        const part = known(index);
        return part ? { ok: true, text: part.text, timing: part.timing } : undefined;
    });
    const todo = paths.map((_, index) => index).filter((index) => !outcomes[index]);
    let next = 0;
    let failed = false;
    // Each worker takes the next part until all are done or one fails (after
    // a refusal for minutes the rest would only be refused too); parts already
    // in flight finish (and clean up) before the meeting reports.
    const worker = async () => {
        while (!failed && next < todo.length) {
            const index = todo[next++];
            deps.onPart(index + 1, paths.length);
            const outcome = await transcribePart(index);
            outcomes[index] = outcome;
            if (!outcome.ok) failed = true;
            else if (deps.onPartDone) {
                try {
                    await deps.onPartDone(index, { text: outcome.text, timing: outcome.timing });
                } catch (error) {
                    console.warn('[Meeting] Part text kept in memory only', error);
                }
            }
        }
    };
    const workers = Math.max(1, Math.min(deps.concurrency ?? 1, Math.max(1, todo.length)));
    await Promise.all(Array.from({ length: workers }, worker));

    const failure = outcomes.find((outcome): outcome is Extract<PartOutcome, { ok: false }> => !!outcome && !outcome.ok);
    if (failure) {
        return {
            success: false, text: '', error: failure.error,
            ...(failure.errorKind ? { errorKind: failure.errorKind } : {}),
            partial: outcomes.map((outcome) => (outcome?.ok ? { text: outcome.text, timing: outcome.timing } : null)),
        };
    }
    const done = outcomes as Extract<PartOutcome, { ok: true }>[];
    return {
        success: true,
        text: done.map((part) => part.text).filter(Boolean).join('\n\n'),
        parts: done.map((part) => part.timing),
        partTexts: done.map((part) => part.text),
    };
}

/** Keep raw parts until all encrypted copies exist; clean up a failed attempt. */
export async function persistMeetingParts(
    paths: string[], save: (uri: string) => Promise<string>, remove: (uri: string) => Promise<void>,
): Promise<string[]> {
    const saved: string[] = [];
    try {
        for (const path of paths) saved.push(await save(path));
        return saved;
    } catch (error) {
        for (const path of saved) await remove(path).catch(() => undefined);
        throw error;
    }
}
