const test = require('node:test');
const assert = require('node:assert/strict');
const pdf = require('../.test-build/drawing/drawing/pdfWriter');

// A tiny valid JPEG (1x1, grey).
const JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

test('base64 round-trips through binary for every length', () => {
    for (const s of ['', 'a', 'ab', 'abc', 'abcd', '\x00\xff\x80binary']) {
        const b64 = Buffer.from(s, 'latin1').toString('base64');
        assert.equal(pdf.base64ToBinary(b64), s);
        assert.equal(pdf.binaryToBase64(s), b64);
    }
});

test('the PDF has a page per image, a correct xref and the JPEG bytes intact', () => {
    const out = Buffer.from(pdf.buildImagePdf([
        { jpegBase64: JPEG, pixelWidth: 1, pixelHeight: 1, width: 595, height: 842 },
        { jpegBase64: JPEG, pixelWidth: 1, pixelHeight: 1, width: 595, height: 300.5 },
    ]), 'base64');
    const text = out.toString('latin1');
    assert.ok(text.startsWith('%PDF-1.4'));
    assert.ok(text.trimEnd().endsWith('%%EOF'));
    assert.match(text, /\/Count 2/);
    assert.match(text, /\/MediaBox \[0 0 595 300\.5\]/);
    assert.ok(text.includes(Buffer.from(JPEG, 'base64').toString('latin1')), 'JPEG embedded byte for byte');
    // Every xref offset points at "<id> 0 obj".
    const xrefAt = Number(/startxref\n(\d+)/.exec(text)[1]);
    const entries = text.slice(xrefAt).split('\n').slice(3).filter((line) => / 00000 n $/.test(line));
    assert.equal(entries.length, 8);
    entries.forEach((line, index) => {
        const offset = Number(line.slice(0, 10));
        assert.ok(text.startsWith(`${index + 1} 0 obj`, offset), `object ${index + 1} at ${offset}`);
    });
});
