const test = require('node:test');
const assert = require('node:assert/strict');
const {
    applyInkActions,
    describeInk,
    dominantColor,
    frameFor,
    parseInkActions,
    selectionArea,
    svgPathToPolylines,
} = require('../.test-build/drawing/drawing/inkAssist');
const { drawingReducer, initialDrawingState } = require('../.test-build/drawing/drawing/drawingModel');

const stroke = (x, y, color = '#1D1D1F') => ({ tool: 'fountain', color, size: 2, points: [x, y, 0.5, x + 40, y, 0.5] });
const label = (text, x, y) => ({ x, y, text, size: 20, color: '#1D1D1F' });
const content = (strokes, texts = []) => ({ strokes, texts, paper: { pattern: 'blank', color: null, layout: 'pages' }, images: [] });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('a frame fits the picture into the size limit, never enlarging more than 2x', () => {
    const big = frameFor({ x: 0, y: 0, width: 2560, height: 1000 });
    assert.equal(big.width, 1280);
    assert.equal(big.scale, 0.5);
    const tiny = frameFor({ x: 0, y: 0, width: 100, height: 50 });
    assert.equal(tiny.scale, 2);
    assert.equal(tiny.width, 200);
});

test('the selection area is its box with room around it', () => {
    const c = content([stroke(100, 100), stroke(300, 200)], [label('hi', 50, 400)]);
    const area = selectionArea(c, [{ width: 30, height: 25 }], { strokes: [0, 1], texts: [0] });
    assert.deepEqual(area, { x: 50 - 48, y: 98 - 48, width: 342 - 50 + 96, height: 425 - 98 + 96 });
    assert.equal(selectionArea(c, [], { strokes: [], texts: [] }), null);
});

test('only ink in the area is described, in picture pixels, with ids the answer can use', () => {
    const c = content([stroke(10, 10), stroke(1000, 1000, '#E53935')], [label('note', 20, 50)]);
    const frame = { area: { x: 0, y: 0, width: 200, height: 100 }, scale: 2, width: 400, height: 200 };
    const { items, refs } = describeInk(c, [{ width: 40, height: 25 }], frame);
    assert.deepEqual(items.map((i) => i.id), ['s0', 't0']);
    assert.deepEqual(items[0].box, [16, 16, 88, 8]);
    assert.equal(items[1].text, 'note');
    assert.equal(refs.strokes.get('s0'), c.strokes[0]);
});

test('SVG paths become polylines: lines, relative moves, closing, curves and arcs', () => {
    assert.deepEqual(svgPathToPolylines('M 0 0 L 10 0 L 10 10 Z'), [[0, 0, 10, 0, 10, 10, 0, 0]]);
    assert.deepEqual(svgPathToPolylines('m5 5 h10 v10'), [[5, 5, 15, 5, 15, 15]]);
    assert.deepEqual(svgPathToPolylines('M0 0 10 0 10 10'), [[0, 0, 10, 0, 10, 10]], 'pairs after M are line-tos');
    const two = svgPathToPolylines('M0 0 L5 5 M20 20 L30 30');
    assert.equal(two.length, 2);
    const curve = svgPathToPolylines('M0 0 C 0 50 100 50 100 0')[0];
    assert.ok(curve.length > 8);
    near(curve[curve.length - 2], 100);
    near(curve[curve.length - 1], 0);
    const arc = svgPathToPolylines('M 0 50 A 50 50 0 0 1 100 50')[0];
    near(arc[arc.length - 2], 100);
    near(arc[arc.length - 1], 50);
    const top = Math.min(...arc.filter((_v, i) => i % 2 === 1));
    assert.ok(Math.abs(top - 0) < 1, 'a half circle through the top');
    assert.deepEqual(svgPathToPolylines('M 0 0 <bad>'), []);
    assert.deepEqual(svgPathToPolylines(''), []);
});

test('answers apply as one edit by identity, in document coordinates', () => {
    const a = stroke(10, 10);
    const b = stroke(100, 10);
    const t = label('x', 0, 0);
    const c = content([a, b], [t]);
    const frame = { area: { x: 100, y: 200, width: 400, height: 300 }, scale: 2, width: 800, height: 600 };
    const refs = { strokes: new Map([['s0', a], ['s1', b]]), texts: new Map([['t0', t]]) };
    // Ink drawn while the request ran sits before the referenced strokes now.
    const drawnMeanwhile = stroke(0, 0, '#000000');
    const now = { ...c, strokes: [drawnMeanwhile, a, b] };
    const result = applyInkActions(now, [
        { type: 'delete', ids: ['s0', 'ghost'] },
        { type: 'move', ids: ['s1', 't0'], dx: 20, dy: -10 },
        { type: 'recolor', ids: ['s1'], color: '#E53935' },
        { type: 'add_text', x: 40, y: 60, text: '= 42', size: 'l' },
        { type: 'add_paths', paths: [{ d: 'M 0 0 L 100 0', width: 'bold', color: '#43A047' }] },
        { type: 'write_note', markdown: '## Summary\n- one', mode: 'append' },
    ], frame, refs, '#123456');

    assert.equal(result.changed, true);
    const strokes = result.content.strokes;
    assert.equal(strokes[0], drawnMeanwhile, 'ink drawn meanwhile is kept');
    assert.equal(strokes.length, 3);
    assert.deepEqual(strokes[1].points, [110, 5, 0.5, 150, 5, 0.5], 'moved by half the picture pixels');
    assert.equal(strokes[1].color, '#E53935', 'recolor follows the moved stroke');
    assert.deepEqual(strokes[2].points, [100, 200, 0.5, 150, 200, 0.5]);
    assert.equal(strokes[2].shape, true);
    assert.equal(strokes[2].color, '#43A047');
    assert.deepEqual(result.content.texts[0], { ...t, x: 10, y: -5 });
    assert.deepEqual(result.content.texts[1], { x: 120, y: 230, text: '= 42', size: 28, color: '#123456' });
    assert.deepEqual(result.notes, [{ markdown: '## Summary\n- one', mode: 'append' }]);

    const s = drawingReducer(initialDrawingState(now), { type: 'replaceContent', content: result.content });
    assert.equal(s.undo.length, 1, 'one undo step');
    assert.equal(drawingReducer(s, { type: 'undo' }).content, now);
});

test('a reply-only answer leaves the drawing untouched', () => {
    const c = content([stroke(0, 0)]);
    const result = applyInkActions(c, [{ type: 'write_note', markdown: 'text' }], frameFor({ x: 0, y: 0, width: 10, height: 10 }), { strokes: new Map(), texts: new Map() }, '#000000');
    assert.equal(result.changed, false);
    assert.equal(result.content, c);
    const s = initialDrawingState(c);
    assert.equal(drawingReducer(s, { type: 'replaceContent', content: c }), s, 'no empty undo step');
});

test('server answers are checked again on the device', () => {
    const actions = parseInkActions([
        { type: 'add_text', x: 1, y: 2, text: 'a', size: 'xl', color: 'red' },
        { type: 'add_text', x: 'no', y: 2, text: 'a' },
        { type: 'add_paths', paths: [{ d: 'M0 0L1 1', width: 'huge' }, { nope: 1 }] },
        { type: 'recolor', ids: ['s1'], color: 'blue' },
        { type: 'move', ids: ['s1', 7], dx: 1, dy: 2 },
        { type: 'explode' },
        null,
    ]);
    assert.deepEqual(actions, [
        { type: 'add_text', x: 1, y: 2, text: 'a', size: 'm', color: undefined },
        { type: 'add_paths', paths: [{ d: 'M0 0L1 1', color: undefined, width: 'normal' }] },
        { type: 'move', ids: ['s1'], dx: 1, dy: 2 },
    ]);
    assert.deepEqual(parseInkActions('nope'), []);
});

test('new ink takes the colour the page is mostly written in', () => {
    const marker = { ...stroke(0, 0, '#FDD835'), tool: 'marker', points: new Array(300).fill(1) };
    assert.equal(dominantColor([stroke(0, 0, '#1E88E5'), stroke(0, 0, '#1E88E5'), stroke(0, 0, '#000000'), marker], '#1D1D1F'), '#1E88E5');
    assert.equal(dominantColor([], '#1D1D1F'), '#1D1D1F');
});
