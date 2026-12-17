import { estimateLabelWidth } from '../utils/toolbarLayout';

/**
 * Sizes of the drawing editor's header (see DrawingEditor styles): 44dp icon
 * buttons, 4dp gaps between children, 8dp padding on each side.
 */
export const DRAWING_HEADER_BUTTON = 44;
export const DRAWING_HEADER_GAP = 4;
export const DRAWING_HEADER_PADDING = 8;
/** The Done pill: 18 + 18 padding and 4 margin around its 15dp label. */
const DONE_LABEL_FONT = 15;
const DONE_PILL_CHROME = 18 * 2 + 4;

export interface DrawingHeaderInput {
    /** Room the header has: window width minus the side insets. */
    width: number;
    fontScale: number;
    /** The Done label in the current language. */
    doneLabel: string;
    /** The tools sit in the header itself (very wide screens); the ⌃ toggle is then hidden. */
    inlineTools: boolean;
    /** Record and listen buttons can appear (both slots are counted, so nothing jumps after a recording). */
    recording: boolean;
}

export interface DrawingHeaderLayout {
    /**
     * Pen/finger, record, listen, insert, share and paper sit in the header.
     * When false they move to the start of the row under the header, which is
     * then shown even while the tools are hidden.
     */
    actionsInHeader: boolean;
    /** Done shows its word; otherwise a ✓ icon of a header button's size. */
    labelDone: boolean;
}

/** Width of a header row with these many icon buttons, a spacer and Done. */
const rowWidth = (icons: number, done: number): number =>
    // Children: the icons, the spacer (0 wide) and Done; a gap between each pair.
    2 * DRAWING_HEADER_PADDING + icons * DRAWING_HEADER_BUTTON + done + (icons + 1) * DRAWING_HEADER_GAP;

/**
 * Decides from the header's width and the number and size of its buttons what
 * stays in the one-row header. Close and Done are never moved: the fixed part
 * (✕, Undo, Redo, ⌃, AI, ✓) needs 304dp, below any phone's width. The
 * layout depends only on the window, text size and language, never on state
 * (the pen button and the listen slot are counted before they appear), so the
 * header does not jump while drawing.
 */
export const drawingHeaderLayout = ({ width, fontScale, doneLabel, inlineTools, recording }: DrawingHeaderInput): DrawingHeaderLayout => {
    // ✕, Undo, Redo, ⌃ (unless the tools are inline), AI.
    const fixed = inlineTools ? 4 : 5;
    // Pen/finger, insert, share, paper; record and listen where recording is offered.
    const actions = 4 + (recording ? 2 : 0);
    const label = doneLabel.trim();
    const labelWidth = label
        ? DONE_PILL_CHROME + estimateLabelWidth(label, DONE_LABEL_FONT * Math.max(1, fontScale || 1))
        : Infinity;
    const icon = DRAWING_HEADER_BUTTON;
    const actionsInHeader = inlineTools || rowWidth(fixed + actions, icon) <= width;
    const icons = fixed + (actionsInHeader ? actions : 0);
    const labelDone = rowWidth(icons, labelWidth) <= width;
    return { actionsInHeader, labelDone };
};

/** Width the fixed part of the header needs (Close and Done always fit above this). */
export const drawingHeaderMinWidth = (inlineTools = false): number => rowWidth(inlineTools ? 4 : 5, DRAWING_HEADER_BUTTON);
