const test = require('node:test');
const assert = require('node:assert/strict');
const {
    languageCode,
    speakerLanguages,
    rememberHeard,
    pickLiveLanguage,
    canTrustLiveText,
    speechOverlap,
    confirmedLanguage,
    OTHER_LANGUAGE,
    HEARD_HISTORY_SIZE,
} = require('../.test-build/speechLanguage/speechLanguage');

test('language codes: tags, underscores, Whisper names and aliases', () => {
    assert.equal(languageCode('ru-RU'), 'ru');
    assert.equal(languageCode('en_US'), 'en');
    assert.equal(languageCode('Russian'), 'ru');
    assert.equal(languageCode('cmn-Hans-CN'), 'zh');
    assert.equal(languageCode(''), '');
    assert.equal(languageCode(undefined), '');
    assert.deepEqual(speakerLanguages(['ru-RU', 'en-US', 'ru-BY']), ['ru', 'en']);
});

test('live language: settings first, then the last confirmed, then the phone', () => {
    assert.equal(pickLiveLanguage('de', ['ru-RU'], ['ru']), 'de');
    assert.equal(pickLiveLanguage('auto', ['en-US'], ['ru', 'ru']), 'ru');
    assert.equal(pickLiveLanguage('auto', ['en-US'], ['ru', OTHER_LANGUAGE]), 'ru');
    assert.equal(pickLiveLanguage('auto', ['en-US', 'ru-RU'], []), 'en');
    assert.equal(pickLiveLanguage('auto', [], []), 'auto');
});

test('history keeps the last few confirmations', () => {
    let history = [];
    for (let i = 0; i < HEARD_HISTORY_SIZE + 2; i++) history = rememberHeard(history, i % 2 ? 'ru' : 'en-US');
    assert.equal(history.length, HEARD_HISTORY_SIZE);
    assert.equal(history.at(-1), 'en');
    assert.equal(rememberHeard([], '').at(-1), OTHER_LANGUAGE);
});

test('trust: a chosen language is always trusted', () => {
    assert.equal(canTrustLiveText({ setting: 'ru', liveLanguage: 'ru', history: [] }), true);
});

test('trust: a new user waits for Whisper until the language is confirmed three times', () => {
    const base = { setting: 'auto', liveLanguage: 'ru' };
    assert.equal(canTrustLiveText({ ...base, history: [] }), false);
    assert.equal(canTrustLiveText({ ...base, history: ['ru', 'ru'] }), false);
    assert.equal(canTrustLiveText({ ...base, history: ['ru', 'ru', 'ru'] }), true);
});

test('trust: someone switching languages keeps Whisper', () => {
    const base = { setting: 'auto', liveLanguage: 'ru' };
    assert.equal(canTrustLiveText({ ...base, history: ['ru', 'ru', 'en', 'ru', 'ru'] }), false);
    assert.equal(canTrustLiveText({ ...base, history: ['ru', 'ru', OTHER_LANGUAGE] }), false);
    assert.equal(canTrustLiveText({ ...base, liveLanguage: 'en', history: ['ru', 'ru', 'ru'] }), false);
});

test('trust: the recognizer’s own confident detection (Android 14+)', () => {
    const base = { setting: 'auto', liveLanguage: 'en-US', history: [] };
    assert.equal(canTrustLiveText({ ...base, detected: { language: 'en-US', confidence: 0.8 } }), true);
    assert.equal(canTrustLiveText({ ...base, detected: { language: 'en-US', confidence: 0.5 } }), false);
    assert.equal(canTrustLiveText({ ...base, detected: { language: 'ru-RU', confidence: 1 } }), false);
});

test('trust: no live language, no trust', () => {
    assert.equal(canTrustLiveText({ setting: 'auto', liveLanguage: 'auto', history: ['ru', 'ru', 'ru'] }), false);
    assert.equal(canTrustLiveText({ setting: 'auto', liveLanguage: '', history: ['ru', 'ru', 'ru'] }), false);
});

test('overlap: the same speech agrees, the wrong language does not', () => {
    assert.ok(speechOverlap('Реши эту задачу, пожалуйста', 'реши эту задачу пожалуйста') > 0.9);
    assert.ok(speechOverlap('Объясни, что здесь написано', 'объясни что тут написано') >= 0.6);
    assert.ok(speechOverlap('ready the Zuckerberg', 'реши задачу') < 0.2);
    assert.equal(speechOverlap('', 'что-то'), 0);
    assert.ok(speechOverlap('ещё раз', 'еще раз') > 0.9);
});

test('confirmed language: agreement confirms the live language', () => {
    assert.equal(confirmedLanguage({ liveText: 'реши задачу', liveLanguage: 'ru-RU', whisperText: 'Реши задачу.' }), 'ru');
});

test('confirmed language: disagreement takes Whisper’s language, else unknown', () => {
    const wrong = { liveText: 'ready the Zuckerberg', liveLanguage: 'en-US', whisperText: 'Реши задачу.' };
    assert.equal(confirmedLanguage({ ...wrong, whisperLanguage: 'ru' }), 'ru');
    assert.equal(confirmedLanguage({ ...wrong, whisperLanguage: 'russian' }), 'ru');
    assert.equal(confirmedLanguage(wrong), OTHER_LANGUAGE);
    assert.equal(confirmedLanguage({ liveText: '', liveLanguage: 'ru', whisperText: 'Привет', whisperLanguage: 'ru' }), 'ru');
});
