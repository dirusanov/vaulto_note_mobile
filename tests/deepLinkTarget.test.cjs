const test = require('node:test');
const assert = require('node:assert/strict');
const { deepLinkStackAction } = require('../.test-build/deepLinkTarget/deepLinkTarget.js');

const list = { name: 'NotesList', params: undefined };

test('vaultonote://new over an open note opens a new note, not the open one', () => {
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: {} }, { name: 'NoteEdit', params: { noteId: 'a' } }), 'push');
});

test('vaultonote://new over a draft the same screen just created still opens a new note', () => {
    // A blank note gets its id via setParams as soon as it is saved once.
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: {} }, { name: 'NoteEdit', params: { noteId: 'draft-1' } }), 'push');
});

test('vaultonote://new over a still blank new note reuses it (double tap on the widget)', () => {
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: {} }, { name: 'NoteEdit', params: undefined }), 'navigate');
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: {} }, { name: 'NoteEdit', params: { noteId: undefined } }), 'navigate');
});

test('a new note of another kind is not mistaken for the blank one on screen', () => {
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: { initialDrawing: true } }, { name: 'NoteEdit', params: {} }), 'push');
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: {} }, { name: 'NoteEdit', params: { initialTag: 'work' } }), 'push');
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: { initialDrawing: true } }, { name: 'NoteEdit', params: { initialDrawing: true } }), 'navigate');
});

test('new note from the list, other screens or a cold start (nothing focused yet)', () => {
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: {} }, list), 'push');
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: {} }, { name: 'Settings' }), 'push');
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: {} }, undefined), 'push');
});

test('vaultonote://note/<id>: the same note stays, another note opens on top', () => {
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: { noteId: 'a' } }, { name: 'NoteEdit', params: { noteId: 'a' } }), 'navigate');
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: { noteId: 'b' } }, { name: 'NoteEdit', params: { noteId: 'a' } }), 'push');
    assert.equal(deepLinkStackAction({ name: 'NoteEdit', params: { noteId: 'b' } }, { name: 'NoteEdit', params: {} }), 'push');
});

test('list, record and chat links keep navigating back to their screen', () => {
    const note = { name: 'NoteEdit', params: { noteId: 'a' } };
    assert.equal(deepLinkStackAction({ name: 'NotesList', params: { startRecordingAt: 1 } }, note), 'navigate');
    assert.equal(deepLinkStackAction({ name: 'NotesList' }, note), 'navigate');
    assert.equal(deepLinkStackAction({ name: 'AskNotes' }, note), 'navigate');
});

const { queryParams, cleanTag, safeDecode } = require('../.test-build/deepLinkTarget/deepLinkTarget.js');

test('widget links: query parameters are decoded, tags kept to letters, digits, _ and -', () => {
    assert.deepEqual(queryParams('tag=%D0%BF%D0%BE%D0%BA%D1%83%D0%BF%D0%BA%D0%B8&q=What+%26+why%3F'), { tag: 'покупки', q: 'What & why?' });
    assert.deepEqual(queryParams(undefined), {});
    assert.deepEqual(queryParams('bad=%E0%A4%A'), { bad: '%E0%A4%A' });
    assert.equal(cleanTag('#Work'), 'work');
    assert.equal(cleanTag('идеи_2026'), 'идеи_2026');
    assert.equal(cleanTag('two words'), undefined);
    assert.equal(cleanTag('<script>'), undefined);
    assert.equal(cleanTag(''), undefined);
    assert.equal(safeDecode('a%20b'), 'a b');
});
