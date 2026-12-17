const test = require('node:test');
const assert = require('node:assert/strict');
const { offersSpeechOnly } = require('../.test-build/offlineChoice/offlineChoice.js');

const MB = 1024 * 1024;
const full = { llmKey: 'qwen-best', downloadBytes: 2900 * MB };
const speech = { llmKey: null, downloadBytes: 190 * MB };

test('speech alone is offered when the plan also downloads the AI model', () => {
    assert.equal(offersSpeechOnly(full, speech), true);
});

test('nothing to offer when the plan is speech only already', () => {
    assert.equal(offersSpeechOnly({ llmKey: null, downloadBytes: 190 * MB }, speech), false);
});

test('nothing to offer when speech is on the phone and only AI is missing', () => {
    assert.equal(offersSpeechOnly({ llmKey: 'qwen-best', downloadBytes: 2700 * MB }, { llmKey: null, downloadBytes: 0 }), false);
});

test('nothing to offer when the speech model does not fit or saves nothing', () => {
    assert.equal(offersSpeechOnly(full, null), false);
    assert.equal(offersSpeechOnly(full, { llmKey: null, downloadBytes: full.downloadBytes }), false);
});
