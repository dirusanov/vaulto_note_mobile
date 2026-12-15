import { InkImage, InkStroke, InkText, eraseStroke, strokeHit } from './ink';
import { DEFAULT_PAPER, PaperStyle } from './paper';

// The editable content of a drawing and its undo history, as a pure reducer.
// The canvas and the editor only dispatch actions; every rule about what an
// edit does (and what one undo step is) lives here and is unit-tested.

export type DrawingContent = {
    strokes: InkStroke[];
    texts: InkText[];
    paper: PaperStyle;
    /** Photos and PDF pages under the ink (absent in drawings made before them). */
    images?: InkImage[];
};

export type DrawingState = {
    content: DrawingContent;
    undo: DrawingContent[];
    redo: DrawingContent[];
    /** Content before the eraser drag in progress, so one drag is one undo step. */
    eraseStart: DrawingContent | null;
};

/** Measured size of a label, needed to erase it (text width depends on the font). */
export type TextBox = { width: number; height: number };

/** The eraser rubs out the ink under it, or takes whole strokes it touches. */
export type EraseMode = 'partial' | 'stroke';

/** Strokes, labels and pictures picked with the lasso, by index. */
export type Selection = { strokes: number[]; texts: number[]; images?: number[] };

export const EMPTY_SELECTION: Selection = { strokes: [], texts: [], images: [] };

const isEmptySelection = (selection: Selection): boolean =>
    !selection.strokes.length && !selection.texts.length && !(selection.images && selection.images.length);

/**
 * How a dragged selection is placed: scaled by `scale` and turned by `angle`
 * (radians) about the pivot (px, py), then moved by (dx, dy).
 */
export type SelectionTransform = { dx: number; dy: number; scale: number; angle: number; px: number; py: number };

export const IDENTITY_TRANSFORM: SelectionTransform = { dx: 0, dy: 0, scale: 1, angle: 0, px: 0, py: 0 };

/** The smallest and largest a selection may be scaled in one drag. */
export const MIN_SELECTION_SCALE = 0.1;
export const MAX_SELECTION_SCALE = 10;

export const isIdentityTransform = (t: SelectionTransform): boolean =>
    !t.dx && !t.dy && t.scale === 1 && !t.angle;

/** Where (x, y) lands under the transform. */
export const transformPoint = (t: SelectionTransform, x: number, y: number): { x: number; y: number } => {
    const cos = Math.cos(t.angle) * t.scale;
    const sin = Math.sin(t.angle) * t.scale;
    const rx = x - t.px;
    const ry = y - t.py;
    return { x: t.px + rx * cos - ry * sin + t.dx, y: t.py + rx * sin + ry * cos + t.dy };
};

const pointInPolygon = (x: number, y: number, polygon: number[]): boolean => {
    let inside = false;
    for (let i = 0, j = polygon.length - 2; i < polygon.length; j = i, i += 2) {
        const [xi, yi, xj, yj] = [polygon[i], polygon[i + 1], polygon[j], polygon[j + 1]];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
            inside = !inside;
        }
    }
    return inside;
};

/** A loop thinned to at most `max` vertices (every k-th point), for fast hit tests. */
const thinLoop = (polygon: number[], max: number): number[] => {
    const count = polygon.length / 2;
    if (count <= max) {
        return polygon;
    }
    const step = Math.ceil(count / max);
    const out: number[] = [];
    for (let i = 0; i < count; i += step) {
        out.push(polygon[i * 2], polygon[i * 2 + 1]);
    }
    return out;
};

/** Vertices kept from a lasso loop; finer than a finger can aim. */
const LASSO_MAX_VERTICES = 256;
/** Samples of one stroke that vote on whether it is inside. */
const LASSO_MAX_VOTES = 48;

/**
 * What a lasso loop [x, y, ...] encloses: strokes with most of their samples
 * inside (a stroke only grazed by the loop stays out) and labels whose centre is.
 * Runs on the JS thread as the pen lifts, so a full page must take milliseconds:
 * strokes outside the loop's bounds are skipped and long ones vote by a sample.
 */
export const selectInLasso = (content: DrawingContent, boxes: TextBox[], polygon: number[]): Selection => {
    if (polygon.length < 6) {
        return EMPTY_SELECTION;
    }
    const loop = thinLoop(polygon, LASSO_MAX_VERTICES);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < loop.length; i += 2) {
        minX = Math.min(minX, loop[i]);
        maxX = Math.max(maxX, loop[i]);
        minY = Math.min(minY, loop[i + 1]);
        maxY = Math.max(maxY, loop[i + 1]);
    }
    const inside = (x: number, y: number) => x >= minX && x <= maxX && y >= minY && y <= maxY && pointInPolygon(x, y, loop);
    const strokes: number[] = [];
    content.strokes.forEach((stroke, index) => {
        const pts = stroke.points;
        const count = Math.floor(pts.length / 3);
        if (!count) {
            return;
        }
        // Most samples must be inside the loop, so most must be inside its bounds.
        let near = 0;
        for (let i = 0; i + 1 < pts.length; i += 3) {
            if (pts[i] >= minX && pts[i] <= maxX && pts[i + 1] >= minY && pts[i + 1] <= maxY) {
                near += 1;
            }
        }
        if (near * 2 <= count) {
            return;
        }
        const step = Math.max(1, Math.ceil(count / LASSO_MAX_VOTES));
        let votes = 0;
        let ayes = 0;
        for (let k = 0; k < count; k += step) {
            votes += 1;
            if (inside(pts[k * 3], pts[k * 3 + 1])) {
                ayes += 1;
            }
        }
        if (ayes / votes > 0.5) {
            strokes.push(index);
        }
    });
    const texts: number[] = [];
    content.texts.forEach((item, index) => {
        const box = boxes[index] || { width: 0, height: 0 };
        if (inside(item.x + box.width / 2, item.y + box.height / 2)) {
            texts.push(index);
        }
    });
    const images: number[] = [];
    (content.images || []).forEach((item, index) => {
        if (inside(item.x + item.width / 2, item.y + item.height / 2)) {
            images.push(index);
        }
    });
    return { strokes, texts, images };
};

export type DrawingAction =
    | { type: 'load'; content: DrawingContent }
    /** Brings back a whole editing session, history included (after the app's tree is remounted). */
    | { type: 'restore'; state: DrawingState }
    | { type: 'addStroke'; stroke: InkStroke }
        /** `path`: further eraser centres [x, y, ...] of the same pass, so a fast move leaves no gaps. */
    | { type: 'eraseAt'; x: number; y: number; path?: number[]; radius: number; boxes: TextBox[]; mode?: EraseMode }
    | { type: 'eraseEnd' }
    | { type: 'addText'; text: InkText }
    | { type: 'updateText'; index: number; patch: Partial<InkText> }
    | { type: 'removeText'; index: number }
    | { type: 'setPaper'; paper: PaperStyle }
    /** Moves the selected strokes and labels by (dx, dy). */
    | { type: 'moveSelection'; selection: Selection; dx: number; dy: number }
    /**
     * Scales, turns and moves the selection as one undo step. Strokes keep their
     * look (width scales with them); labels stay upright, their centre follows
     * and their font scales. `boxes`: measured label sizes, to find centres.
     */
    | { type: 'transformSelection'; selection: Selection; transform: SelectionTransform; boxes: TextBox[] }
    | { type: 'deleteSelection'; selection: Selection }
    /** Ink copied from a drawing, added on top (one undo step); the copies are the last items. */
    | { type: 'paste'; strokes: InkStroke[]; texts: InkText[]; images?: InkImage[]; dx: number; dy: number }
    /** Pictures placed on the drawing (a photo, PDF pages), as one undo step. */
    | { type: 'addImages'; images: InkImage[] }
    /** Handwriting read as text: these strokes give way to the label, as one undo step. */
    | { type: 'convertToText'; strokes: number[]; text: InkText }
    /** Copies the selection, offset by (dx, dy), to the top; the copies are the last items. */
    | { type: 'duplicateSelection'; selection: Selection; dx: number; dy: number }
    | { type: 'recolorSelection'; selection: Selection; color: string }
    /** The drawing assistant's edit, accepted as one undo step. */
    | { type: 'replaceContent'; content: DrawingContent }
    | { type: 'undo' }
    | { type: 'redo' };

const HISTORY_LIMIT = 100;

export const emptyContent = (paper: PaperStyle = DEFAULT_PAPER): DrawingContent => ({ strokes: [], texts: [], paper, images: [] });

export const initialDrawingState = (content: DrawingContent = emptyContent()): DrawingState => ({
    content,
    undo: [],
    redo: [],
    eraseStart: null,
});

const commit = (state: DrawingState, content: DrawingContent): DrawingState => ({
    content,
    undo: [...state.undo.slice(-(HISTORY_LIMIT - 1)), state.content],
    redo: [],
    eraseStart: null,
});

const textHit = (item: InkText, box: TextBox | undefined, x: number, y: number, radius: number): boolean => {
    if (!box) {
        return false;
    }
    return x >= item.x - radius && x <= item.x + box.width + radius
        && y >= item.y - radius && y <= item.y + box.height + radius;
};

const shiftStroke = (stroke: InkStroke, dx: number, dy: number): InkStroke => {
    const points = stroke.points.slice();
    for (let i = 0; i + 1 < points.length; i += 3) {
        points[i] += dx;
        points[i + 1] += dy;
    }
    return { ...stroke, points };
};

const transformStroke = (stroke: InkStroke, t: SelectionTransform): InkStroke => {
    const points = stroke.points.slice();
    for (let i = 0; i + 1 < points.length; i += 3) {
        const p = transformPoint(t, points[i], points[i + 1]);
        points[i] = p.x;
        points[i + 1] = p.y;
    }
    return t.scale === 1 ? { ...stroke, points } : { ...stroke, points, size: stroke.size * t.scale };
};

const transformImage = (item: InkImage, t: SelectionTransform): InkImage => {
    // Pictures stay upright, like labels: their centre follows, their size scales.
    const centre = transformPoint(t, item.x + item.width / 2, item.y + item.height / 2);
    const width = item.width * t.scale;
    const height = item.height * t.scale;
    return { ...item, x: centre.x - width / 2, y: centre.y - height / 2, width, height };
};

const pickedImages = (content: DrawingContent, selection: Selection) => new Set((selection.images || []).filter((index) => content.images && content.images[index]));

const transformText = (item: InkText, box: TextBox | undefined, t: SelectionTransform): InkText => {
    const w = box ? box.width : 0;
    const h = box ? box.height : 0;
    const centre = transformPoint(t, item.x + w / 2, item.y + h / 2);
    return {
        ...item,
        x: centre.x - (w * t.scale) / 2,
        y: centre.y - (h * t.scale) / 2,
        size: item.size * t.scale,
    };
};

export const drawingReducer = (state: DrawingState, action: DrawingAction): DrawingState => {
    switch (action.type) {
        case 'load':
            return initialDrawingState(action.content);
        case 'replaceContent':
            return action.content === state.content ? state : commit(state, action.content);
        case 'restore':
            return { ...action.state, eraseStart: null };
        case 'addStroke':
            return commit(state, { ...state.content, strokes: [...state.content.strokes, action.stroke] });
        case 'eraseAt': {
            const { strokes, texts } = state.content;
            const centres = [action.x, action.y, ...(action.path || [])];
            let strokesChanged = false;
            const keptStrokes: InkStroke[] = [];
            for (const stroke of strokes) {
                // Most strokes are untouched. Don't allocate an array per stroke
                // per eraser sample, or repeatedly copy the whole page's list.
                let pieces: InkStroke[] | null = null;
                for (let c = 0; c + 1 < centres.length; c += 2) {
                    const x = centres[c];
                    const y = centres[c + 1];
                    if (action.mode === 'stroke') {
                        if (strokeHit(stroke, x, y, action.radius)) {
                            pieces = [];
                            break;
                        }
                    } else if (!pieces) {
                        pieces = eraseStroke(stroke, x, y, action.radius);
                    } else {
                        const next: InkStroke[] = [];
                        for (const piece of pieces) {
                            const cut = eraseStroke(piece, x, y, action.radius);
                            if (cut) {
                                next.push(...cut);
                            } else {
                                next.push(piece);
                            }
                        }
                        pieces = next;
                        if (!pieces.length) {
                            break;
                        }
                    }
                }
                if (pieces) {
                    strokesChanged = true;
                    keptStrokes.push(...pieces);
                } else {
                    keptStrokes.push(stroke);
                }
            }
            // A label is one piece: rubbing out part of it takes the eraser over it,
            // not just its edge brushing the box.
            const textReach = action.mode === 'stroke' ? action.radius : 0;
            const keptTexts = texts.filter((item, index) => {
                for (let c = 0; c + 1 < centres.length; c += 2) {
                    if (textHit(item, action.boxes[index], centres[c], centres[c + 1], textReach)) {
                        return false;
                    }
                }
                return true;
            });
            if (!strokesChanged && keptTexts.length === texts.length) {
                return state;
            }
            const content = { ...state.content, strokes: strokesChanged ? keptStrokes : strokes, texts: keptTexts.length === texts.length ? texts : keptTexts };
            if (state.eraseStart) {
                // Same drag: extend the step that is already on the undo stack.
                return { ...state, content };
            }
            return { ...commit(state, content), eraseStart: state.content };
        }
        case 'eraseEnd':
            return state.eraseStart ? { ...state, eraseStart: null } : state;
        case 'addText':
            if (!action.text.text.trim()) {
                return state;
            }
            return commit(state, { ...state.content, texts: [...state.content.texts, action.text] });
        case 'updateText': {
            const current = state.content.texts[action.index];
            if (!current) {
                return state;
            }
            const next = { ...current, ...action.patch };
            if (!next.text.trim()) {
                return drawingReducer(state, { type: 'removeText', index: action.index });
            }
            if (Object.keys(action.patch).every((key) => (current as any)[key] === (next as any)[key])) {
                return state;
            }
            const texts = state.content.texts.slice();
            texts[action.index] = next;
            return commit(state, { ...state.content, texts });
        }
        case 'removeText':
            if (!state.content.texts[action.index]) {
                return state;
            }
            return commit(state, {
                ...state.content,
                texts: state.content.texts.filter((_item, index) => index !== action.index),
            });
        case 'setPaper':
            const { pattern, color, layout } = state.content.paper;
            if (pattern === action.paper.pattern && color === action.paper.color && layout === action.paper.layout) {
                return state;
            }
            return commit(state, { ...state.content, paper: action.paper });
        case 'moveSelection': {
            const { selection, dx, dy } = action;
            if ((!dx && !dy) || isEmptySelection(selection)) {
                return state;
            }
            const pickedStrokes = new Set(selection.strokes);
            const pickedTexts = new Set(selection.texts);
            const images = pickedImages(state.content, selection);
            return commit(state, {
                ...state.content,
                strokes: state.content.strokes.map((stroke, index) => (pickedStrokes.has(index) ? shiftStroke(stroke, dx, dy) : stroke)),
                texts: state.content.texts.map((item, index) => (pickedTexts.has(index) ? { ...item, x: item.x + dx, y: item.y + dy } : item)),
                ...(images.size ? { images: (state.content.images || []).map((item, index) => (images.has(index) ? { ...item, x: item.x + dx, y: item.y + dy } : item)) } : {}),
            });
        }
        case 'transformSelection': {
            const { selection, boxes } = action;
            const scale = Math.min(MAX_SELECTION_SCALE, Math.max(MIN_SELECTION_SCALE, action.transform.scale || 1));
            const transform = { ...action.transform, scale };
            if (isIdentityTransform(transform) || isEmptySelection(selection)) {
                return state;
            }
            const pickedStrokes = new Set(selection.strokes);
            const pickedTexts = new Set(selection.texts);
            const images = pickedImages(state.content, selection);
            return commit(state, {
                ...state.content,
                strokes: state.content.strokes.map((stroke, index) => (pickedStrokes.has(index) ? transformStroke(stroke, transform) : stroke)),
                texts: state.content.texts.map((item, index) => (pickedTexts.has(index) ? transformText(item, boxes[index], transform) : item)),
                ...(images.size ? { images: (state.content.images || []).map((item, index) => (images.has(index) ? transformImage(item, transform) : item)) } : {}),
            });
        }
        case 'addImages':
            if (!action.images.length) {
                return state;
            }
            return commit(state, { ...state.content, images: [...(state.content.images || []), ...action.images] });
        case 'paste': {
            if (!action.strokes.length && !action.texts.length && !(action.images && action.images.length)) {
                return state;
            }
            const pastedImages = (action.images || []).map((item) => ({ ...item, x: item.x + action.dx, y: item.y + action.dy }));
            return commit(state, {
                ...state.content,
                // A recording belongs to the drawing it was made in: copies keep no times.
                strokes: [...state.content.strokes, ...action.strokes.map((stroke) => {
                    const { rec: _rec, at: _at, ...rest } = shiftStroke(stroke, action.dx, action.dy);
                    return rest;
                })],
                texts: [...state.content.texts, ...action.texts.map((item) => ({ ...item, x: item.x + action.dx, y: item.y + action.dy }))],
                ...(pastedImages.length ? { images: [...(state.content.images || []), ...pastedImages] } : {}),
            });
        }
        case 'convertToText': {
            const gone = new Set(action.strokes.filter((index) => state.content.strokes[index]));
            if (!gone.size || !action.text.text.trim()) {
                return state;
            }
            return commit(state, {
                ...state.content,
                strokes: state.content.strokes.filter((_stroke, index) => !gone.has(index)),
                texts: [...state.content.texts, action.text],
            });
        }
        case 'deleteSelection': {
            const pickedStrokes = new Set(action.selection.strokes);
            const pickedTexts = new Set(action.selection.texts);
            const images = pickedImages(state.content, action.selection);
            if (!pickedStrokes.size && !pickedTexts.size && !images.size) {
                return state;
            }
            return commit(state, {
                ...state.content,
                strokes: state.content.strokes.filter((_stroke, index) => !pickedStrokes.has(index)),
                texts: state.content.texts.filter((_item, index) => !pickedTexts.has(index)),
                ...(images.size ? { images: (state.content.images || []).filter((_item, index) => !images.has(index)) } : {}),
            });
        }
        case 'duplicateSelection': {
            const { selection, dx, dy } = action;
            if (isEmptySelection(selection)) {
                return state;
            }
            const { strokes, texts } = state.content;
            const images = state.content.images || [];
            const copiedImages = (selection.images || []).filter((index) => images[index]).map((index) => ({ ...images[index], x: images[index].x + dx, y: images[index].y + dy }));
            return commit(state, {
                ...state.content,
                strokes: [...strokes, ...selection.strokes.filter((index) => strokes[index]).map((index) => shiftStroke(strokes[index], dx, dy))],
                texts: [...texts, ...selection.texts.filter((index) => texts[index]).map((index) => ({ ...texts[index], x: texts[index].x + dx, y: texts[index].y + dy }))],
                ...(copiedImages.length ? { images: [...images, ...copiedImages] } : {}),
            });
        }
        case 'recolorSelection': {
            const pickedStrokes = new Set(action.selection.strokes);
            const pickedTexts = new Set(action.selection.texts);
            const { strokes, texts } = state.content;
            if (![...pickedStrokes].some((index) => strokes[index] && strokes[index].color !== action.color)
                && ![...pickedTexts].some((index) => texts[index] && texts[index].color !== action.color)) {
                return state;
            }
            return commit(state, {
                ...state.content,
                strokes: strokes.map((stroke, index) => (pickedStrokes.has(index) ? { ...stroke, color: action.color } : stroke)),
                texts: texts.map((item, index) => (pickedTexts.has(index) ? { ...item, color: action.color } : item)),
            });
        }
        case 'undo': {
            const previous = state.undo[state.undo.length - 1];
            if (!previous) {
                return state;
            }
            return { content: previous, undo: state.undo.slice(0, -1), redo: [...state.redo, state.content], eraseStart: null };
        }
        case 'redo': {
            const next = state.redo[state.redo.length - 1];
            if (!next) {
                return state;
            }
            return { content: next, undo: [...state.undo, state.content], redo: state.redo.slice(0, -1), eraseStart: null };
        }
        default:
            return state;
    }
};
