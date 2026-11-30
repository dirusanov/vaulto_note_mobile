const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request) {
    if (request === 'react-native') {
        return {
            Text: () => null,
            StyleSheet: { flatten: (style) => style, create: (styles) => styles },
            Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove() {} }) },
        };
    }
    if (request === 'react') return { createElement: (...args) => ({ args }) };
    return originalLoad.apply(this, arguments);
};
const test = require('node:test');
const assert = require('node:assert/strict');
const audio = require('../.test-build/drawing/drawing/inkAudio');
const { buildDrawingSrc, parseDrawingSrc } = require('../.test-build/drawing/drawing/drawingFormat');
const { eraseStroke } = require('../.test-build/drawing/drawing/ink');
const { drawingReducer, initialDrawingState } = require('../.test-build/drawing/drawing/drawingModel');

const line = (y, extra = {}) => ({ tool: 'ballpoint', color: '#000', size: 2, points: [10, y, 0.5, 60, y, 0.5, 110, y, 0.5], ...extra });

test('a tap finds the written stroke under it, the newest on top; untimed ink is ignored', () => {
    const strokes = [line(10, { rec: 0, at: 1000 }), line(12, { rec: 0, at: 5000 }), line(40)];
    assert.equal(audio.timedStrokeAt(strokes, 50, 11, 4), 1);
    assert.equal(audio.timedStrokeAt(strokes, 50, 40, 4), -1);
    assert.equal(audio.timedStrokeAt(strokes, 50, 90, 4), -1);
});

test('playback starts a little before the stroke, never before the start', () => {
    assert.equal(audio.playFrom(10000), 7500);
    assert.equal(audio.playFrom(800), 0);
    assert.equal(audio.clock(65400), '1:05');
});

test('strokes written later than the position of the same recording are ahead', () => {
    const strokes = [line(10, { rec: 0, at: 1000 }), line(20, { rec: 0, at: 9000 }), line(30, { rec: 1, at: 9000 }), line(40)];
    assert.deepEqual(audio.strokesAhead(strokes, 0, 5000), [1]);
    assert.deepEqual(audio.strokesAhead(strokes, 1, 0), [2]);
    assert.ok(audio.hasTimedInk(strokes, [{ path: 'a' }]));
    assert.ok(!audio.hasTimedInk([line(5)], [{ path: 'a' }]));
});

test('recordings and stroke times survive save and load; unsaved recordings are left out', () => {
    const doc = {
        id: 'd', width: 800,
        strokes: [line(10, { rec: 0, at: 1200 }), line(20), line(30, { rec: 1, at: 50 }), line(40, { rec: 2, at: 70 })],
        recordings: [{ path: 'audio/a.enc', duration: 61.2 }, { path: '', duration: 0 }, { path: 'audio/c.enc', duration: 5 }],
    };
    const back = parseDrawingSrc(buildDrawingSrc(doc));
    assert.deepEqual(back.recordings, [{ path: 'audio/a.enc', duration: 61.2 }, { path: 'audio/c.enc', duration: 5 }]);
    assert.deepEqual([back.strokes[0].rec, back.strokes[0].at], [0, 1200]);
    assert.equal(back.strokes[1].at, undefined);
    assert.equal(back.strokes[2].at, undefined, 'the unsaved recording took its timing with it');
    assert.deepEqual([back.strokes[3].rec, back.strokes[3].at], [1, 70], 'indices follow the kept recordings');
    assert.equal(parseDrawingSrc(buildDrawingSrc({ id: 'x', width: 1, strokes: [line(1)] })).recordings, undefined);
});

test('erasing part of a timed stroke and moving it keep its time', () => {
    const pieces = eraseStroke(line(10, { rec: 0, at: 400 }), 60, 10, 5);
    assert.ok(pieces.length >= 1);
    pieces.forEach((piece) => assert.deepEqual([piece.rec, piece.at], [0, 400]));
    let s = drawingReducer(initialDrawingState(), { type: 'addStroke', stroke: line(10, { rec: 0, at: 400 }) });
    s = drawingReducer(s, { type: 'transformSelection', selection: { strokes: [0], texts: [] }, boxes: [], transform: { dx: 5, dy: 0, scale: 2, angle: 0, px: 0, py: 0 } });
    assert.deepEqual([s.content.strokes[0].rec, s.content.strokes[0].at], [0, 400]);
});

const { drawingBounds } = require('../.test-build/drawing/drawing/drawingFormat');
const { selectInLasso } = require('../.test-build/drawing/drawing/drawingModel');
const photo = (x = 100, y = 100) => ({ x, y, width: 200, height: 100, data: 'FULLJPEG', thumb: 'SMALLJPEG' });

test('pictures survive save and load; the preview embeds only the small copy', () => {
    const doc = { id: 'p', width: 800, strokes: [], images: [photo()] };
    const src = buildDrawingSrc(doc);
    assert.deepEqual(parseDrawingSrc(src).images, [photo()]);
    const svgPart = decodeURIComponent(src.slice(0, src.indexOf('#vaulto-drawing=')));
    assert.ok(svgPart.includes('SMALLJPEG'));
    assert.ok(!svgPart.includes('FULLJPEG'), 'the full picture is not duplicated in the preview');
    assert.deepEqual(drawingBounds([], [], [photo()]), { minX: 100, minY: 100, maxX: 300, maxY: 200 });
});

test('the lasso picks a picture by its centre; move, scale, duplicate and delete handle it', () => {
    let s = drawingReducer(initialDrawingState(), { type: 'addImages', images: [photo()] });
    const sel = selectInLasso(s.content, [], [150, 120, 250, 120, 250, 180, 150, 180]);
    assert.deepEqual(sel.images, [0]);
    s = drawingReducer(s, { type: 'moveSelection', selection: sel, dx: 10, dy: 5 });
    assert.deepEqual([s.content.images[0].x, s.content.images[0].y], [110, 105]);
    s = drawingReducer(s, { type: 'transformSelection', selection: sel, boxes: [], transform: { dx: 0, dy: 0, scale: 2, angle: 1, px: 210, py: 155 } });
    const im = s.content.images[0];
    assert.deepEqual([im.width, im.height], [400, 200], 'scaled, kept upright');
    assert.ok(Math.abs(im.x + 200 - 210) < 1e-9 && Math.abs(im.y + 100 - 155) < 1e-9, 'centre on the pivot stays');
    s = drawingReducer(s, { type: 'duplicateSelection', selection: sel, dx: 24, dy: 24 });
    assert.equal(s.content.images.length, 2);
    s = drawingReducer(s, { type: 'deleteSelection', selection: { strokes: [], texts: [], images: [0, 1] } });
    assert.equal(s.content.images.length, 0);
    s = drawingReducer(s, { type: 'undo' });
    assert.equal(s.content.images.length, 2);
});

test('the note preview of a long drawing with pictures stops at a square and fades out', () => {
    const page = (i) => ({ x: 0, y: i * (Math.round(800 * Math.SQRT2) + 24), width: 800, height: 1131, data: `FULL${i}`, thumb: `THUMB${i}` });
    const doc = { id: 'pdf', width: 800, strokes: [], images: [0, 1, 2, 3, 4].map(page), paper: { pattern: 'blank', color: null, layout: 'pages' } };
    const src = buildDrawingSrc(doc);
    const svg = decodeURIComponent(src.slice(0, src.indexOf('#vaulto-drawing=')));
    const height = Number(/height='(\d+)'/.exec(svg)[1]);
    assert.equal(height, 800);
    assert.ok(svg.includes('THUMB0'));
    assert.ok(!svg.includes('THUMB1') && !svg.includes('THUMB4'), 'pages below the preview are left out of it');
    assert.match(svg, /url\(#f\)/);
    assert.equal(parseDrawingSrc(src).images.length, 5, 'the drawing itself keeps every page');
    const short = decodeURIComponent(buildDrawingSrc({ ...doc, images: [{ ...page(0), height: 300 }] }).split('#vaulto-drawing=')[0]);
    assert.doesNotMatch(short, /url\(#f\)/);
});

test('a drawing with only pictures is not empty; the dark preview inverts the fade too', () => {
    const { drawingHasContent, darkDrawingSvg, firstDrawingSvg } = require('../.test-build/drawing/drawing/drawingFormat');
    const onlyPicture = { id: 'p', width: 800, strokes: [], texts: [], images: [photo()] };
    assert.ok(drawingHasContent(onlyPicture));
    assert.ok(!drawingHasContent({ strokes: [], texts: [], images: [] }));
    assert.ok(firstDrawingSvg(`<img src="${buildDrawingSrc(onlyPicture)}">`), 'the card shows it');
    const dark = darkDrawingSvg("<stop offset='1' stop-color='#FFFFFF'/>");
    assert.doesNotMatch(dark, /#FFFFFF/i);
});
