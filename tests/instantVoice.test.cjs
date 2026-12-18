/**
 * What a finished recording does at once, before any AI (src/utils/instantVoice.ts).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const originalLoad = Module._load;
Module._load = function (request) {
    if (request === 'react-native') {
        return { Text: () => null, StyleSheet: { flatten: (style) => style, create: (styles) => styles } };
    }
    if (request === 'react') {
        return { createElement: (...args) => ({ args }) };
    }
    return originalLoad.apply(this, arguments);
};

const { instantVoicePass } = require('../.test-build/checklistCommand/utils/instantVoice');

const ON = { cleanup: true, structure: true };
const NOTE = 'Покупки:\n- [ ] Купить помидоры\n- [ ] хлеб';

test('"я купил помидоры" ticks the item in place', () => {
    assert.deepEqual(instantVoicePass('Я купил помидоры.', NOTE, ON), {
        kind: 'tick',
        content: 'Покупки:\n- [x] Купить помидоры\n- [ ] хлеб',
    });
});

test('a dictated shopping list goes in as a checklist; the agent gets the words', () => {
    const result = instantVoicePass('Ну, список покупок: молоко, хлеб, яйца.', '', ON);
    assert.equal(result.kind, 'text');
    assert.equal(result.noteText, 'Список покупок:\n- [ ] молоко\n- [ ] хлеб\n- [ ] яйца');
    assert.equal(result.agentText, 'Список покупок: молоко, хлеб, яйца.');
    assert.equal(result.list.kind, 'todo');
});

test('plain dictation goes in cleaned', () => {
    assert.deepEqual(instantVoicePass('Э-э, встреча в среду, нет, в четверг.', NOTE, ON), {
        kind: 'text',
        noteText: 'Встреча в четверг.',
        agentText: 'Встреча в четверг.',
        list: null,
    });
});

test('dictation only: cleaned, but no list and no tick', () => {
    const dictateOnly = { cleanup: true, structure: false };
    assert.equal(instantVoicePass('Я купил помидоры.', NOTE, dictateOnly).kind, 'text');
    assert.equal(instantVoicePass('Ну, список покупок: молоко, хлеб.', '', dictateOnly).noteText, 'Список покупок: молоко, хлеб.');
});

test('with the setting off the words go in exactly as heard', () => {
    const off = { cleanup: false, structure: true };
    assert.deepEqual(instantVoicePass('ну, я купил помидоры', NOTE, off), {
        kind: 'text', noteText: 'ну, я купил помидоры', agentText: 'ну, я купил помидоры', list: null,
    });
});

test('a tick with a hesitation or an amount said as words is still instant', () => {
    assert.deepEqual(instantVoicePass('Э-э, я купил два кило помидоров.', NOTE, ON), {
        kind: 'tick',
        content: 'Покупки:\n- [x] Купить помидоры\n- [ ] хлеб',
    });
});
