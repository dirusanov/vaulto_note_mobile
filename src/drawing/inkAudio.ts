import { InkStroke, strokeHit } from './ink';

// Ink written while recording, played back: which stroke a tap means, where
// to start playing, and which strokes were not yet written at a moment.
// Pure, so it is unit-tested; the recorder and player live in the editor.

/** Playback starts this long before the stroke, to catch the start of the sentence. */
export const PLAY_LEAD_MS = 2500;

/**
 * The stroke with a recording time under (x, y), within `radius`, or -1.
 * The last written one wins where strokes overlap (it is on top).
 */
export const timedStrokeAt = (strokes: InkStroke[], x: number, y: number, radius: number): number => {
    for (let i = strokes.length - 1; i >= 0; i -= 1) {
        const stroke = strokes[i];
        if (stroke.at !== undefined && stroke.rec !== undefined && strokeHit(stroke, x, y, radius)) {
            return i;
        }
    }
    return -1;
};

/** Where to start playing for a stroke written `at` ms into the recording. */
export const playFrom = (at: number): number => Math.max(0, at - PLAY_LEAD_MS);

/**
 * Strokes of recording `rec` written after `positionMs`: shown faded while it
 * plays, so the page fills in as it was written.
 */
export const strokesAhead = (strokes: InkStroke[], rec: number, positionMs: number): number[] => {
    const ahead: number[] = [];
    strokes.forEach((stroke, index) => {
        if (stroke.rec === rec && stroke.at !== undefined && stroke.at > positionMs) {
            ahead.push(index);
        }
    });
    return ahead;
};

/** True when any stroke can be played (it has a time in a saved recording). */
export const hasTimedInk = (strokes: InkStroke[], recordings: { path: string }[] | undefined): boolean =>
    !!recordings && strokes.some((stroke) => stroke.rec !== undefined && !!recordings[stroke.rec]?.path);

/** m:ss for a playback position or length. */
export const clock = (ms: number): string => {
    const total = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
};
