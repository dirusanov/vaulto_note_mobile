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
