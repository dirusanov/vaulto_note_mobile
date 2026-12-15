const test = require('node:test');
const assert = require('node:assert/strict');
const {
    EMPTY_LIVE_TRANSCRIPT,
    applyLiveResult,
    endLiveSession,
    liveTranscriptText,
    joinTranscript,
    pickRecognizerLocale,
} = require('../.test-build/liveTranscript/liveTranscript');

const feed = (events, state = EMPTY_LIVE_TRANSCRIPT) =>
    events.reduce((s, [text, final]) => applyLiveResult(s, text, final), state);

test('Android style: interim per utterance, final commits, next utterance starts empty', () => {
    const state = feed([
        ['Завтра', false],
        ['Завтра нужно позвонить', false],
        ['Завтра нужно позвонить Андрею', true],
        ['Ещё', false],
        ['Ещё отправить документы', false],
    ]);
    assert.equal(state.committed, 'Завтра нужно позвонить Андрею');
    assert.equal(state.interim, 'Ещё отправить документы');
    assert.equal(liveTranscriptText(state), 'Завтра нужно позвонить Андрею Ещё отправить документы');
});

test('iOS style: the session transcript grows and revisions replace the interim', () => {
    const state = feed([
        ['Call', false],
        ['Call and', false],
        ['Call Andrew about', false],
        ['Call Andrew about the contract', false],
    ]);
    assert.equal(state.committed, '');
    assert.equal(state.interim, 'Call Andrew about the contract');
});

test('iOS 18 restart after a pause keeps the words heard before it', () => {
    const state = feed([
        ['Call Andrew about the contract tomorrow', false],
        ['Send', false],
        ['Send the documents', false],
    ]);
    assert.equal(state.committed, 'Call Andrew about the contract tomorrow');
    assert.equal(state.interim, 'Send the documents');
});

test('a shorter revision with the same start is not a restart', () => {
    const state = feed([
        ['Call Andrew about the contract tomorrow morning', false],
        ['Call Andrew', false],
    ]);
    assert.equal(state.committed, '');
    assert.equal(state.interim, 'Call Andrew');
});

test('an empty final keeps the interim words', () => {
    const state = feed([['Buy milk', false], ['', true]]);
    assert.deepEqual(state, { committed: 'Buy milk', interim: '' });
});

test('a session that ends without a final keeps its last words; the next one appends', () => {
    let state = feed([['First part', false]]);
    state = endLiveSession(state);
    assert.deepEqual(state, { committed: 'First part', interim: '' });
    state = feed([['second part', false]], state);
    assert.equal(liveTranscriptText(state), 'First part second part');
});

test('joinTranscript trims and collapses spaces', () => {
    assert.equal(joinTranscript('  a  b ', ' c '), 'a b c');
    assert.equal(joinTranscript('', ' c '), 'c');
    assert.equal(joinTranscript('a', ''), 'a');
});

test('locale: auto follows the phone language', () => {
    assert.equal(pickRecognizerLocale('auto', ['ru-RU', 'en-US'], []), 'ru-RU');
    assert.equal(pickRecognizerLocale('auto', [], []), 'en-US');
});

test('locale: a bare code prefers the phone region, then the usual one', () => {
    assert.equal(pickRecognizerLocale('en', ['en-GB', 'ru-RU'], ['en-US', 'en-GB']), 'en-GB');
    assert.equal(pickRecognizerLocale('ru', ['en-US'], ['ru-RU', 'en-US']), 'ru-RU');
    assert.equal(pickRecognizerLocale('ru', ['en-US'], []), 'ru-RU');
});

test('locale: underscores from iOS are matched and returned as BCP-47', () => {
    assert.equal(pickRecognizerLocale('pt', ['en-US'], ['pt_PT', 'pt_BR']), 'pt-BR');
    assert.equal(pickRecognizerLocale('pt-PT', ['en-US'], ['pt_PT', 'pt_BR']), 'pt-PT');
});

test('locale: falls back to any region of the language, or null', () => {
    assert.equal(pickRecognizerLocale('uk', ['en-US'], ['uk-UA']), 'uk-UA');
    assert.equal(pickRecognizerLocale('de', ['en-US'], ['de-AT']), 'de-AT');
    assert.equal(pickRecognizerLocale('kk', ['en-US'], ['en-US', 'ru-RU']), null);
});

test('locale: Mandarin on Android (cmn-*) is found for zh, simplified by default', () => {
    const android = ['cmn-Hant-TW', 'cmn-Hans-CN', 'en-US'];
    assert.equal(pickRecognizerLocale('zh', ['en-US'], android), 'cmn-Hans-CN');
    assert.equal(pickRecognizerLocale('zh', ['zh-Hant-TW'], android), 'cmn-Hant-TW');
    assert.equal(pickRecognizerLocale('auto', ['zh-Hans-CN'], android), 'cmn-Hans-CN');
    // iOS names
    assert.equal(pickRecognizerLocale('zh', ['en-US'], ['zh_TW', 'zh_CN']), 'zh-CN');
    assert.equal(pickRecognizerLocale('he', ['en-US'], ['iw-IL']), 'iw-IL');
});

test('locale: an empty or odd setting never throws', () => {
    assert.equal(pickRecognizerLocale('', ['de-DE'], []), 'de-DE');
    assert.equal(pickRecognizerLocale('auto', ['en_GB'], ['en-GB']), 'en-GB');
});

const { liveTranscriptTail } = require('../.test-build/liveTranscript/liveTranscript');
const { nextRestart, MAX_FAST_FAILURES } = require('../.test-build/liveTranscript/liveRestart');

test('tail: short text is shown whole', () => {
    const state = { committed: 'one two', interim: 'three' };
    assert.deepEqual(liveTranscriptTail(state, 100), state);
});

test('tail: a long meeting shows only its end, cut at a word, interim whole', () => {
    const committed = Array.from({ length: 500 }, (_, i) => `word${i}`).join(' ');
    const tail = liveTranscriptTail({ committed, interim: 'still speaking' }, 60);
    assert.ok(tail.committed.startsWith('…word'));
    assert.ok(committed.endsWith(tail.committed.slice(1)));
    assert.equal(tail.interim, 'still speaking');
    assert.ok(tail.committed.length - 1 + tail.interim.length <= 60);
});

test('tail: interim filling the room drops the committed text', () => {
    assert.deepEqual(liveTranscriptTail({ committed: 'a b c', interim: 'x'.repeat(10) }, 10), { committed: '', interim: 'x'.repeat(10) });
});

test('restart: a session that ran a while restarts at once and clears failures', () => {
    assert.deepEqual(nextRestart({ fastFailures: 3 }, 60000), { state: { fastFailures: 0 }, delayMs: 150 });
});

test('restart: quick failures back off and then give up', () => {
    let state = { fastFailures: 0 };
    const delays = [];
    for (;;) {
        const next = nextRestart(state, 100);
        state = next.state;
        if (next.delayMs === null) break;
        delays.push(next.delayMs);
    }
    assert.equal(delays.length, MAX_FAST_FAILURES - 1);
    for (let i = 1; i < delays.length; i++) assert.ok(delays[i] >= delays[i - 1]);
    assert.ok(delays.every((d) => d <= 5000));
});

const { MAX_FAST_FAILURES_UNHEARD } = require('../.test-build/liveTranscript/liveRestart');

test('restart: a start that never began (0 ms) is a failure, never a long session', () => {
    let state = { fastFailures: 0 };
    let attempts = 0;
    for (;;) {
        const next = nextRestart(state, 0, true);
        state = next.state;
        if (next.delayMs === null) break;
        attempts += 1;
        assert.ok(attempts < 100, 'must give up');
    }
    assert.equal(attempts, MAX_FAST_FAILURES - 1);
});

test('restart: nothing heard yet gives up sooner (no offline model on iOS)', () => {
    let state = { fastFailures: 0 };
    let tries = 0;
    for (;;) {
        const next = nextRestart(state, 300, false);
        state = next.state;
        if (next.delayMs === null) break;
        tries += 1;
    }
    assert.equal(tries, MAX_FAST_FAILURES_UNHEARD - 1);
    assert.ok(MAX_FAST_FAILURES_UNHEARD < MAX_FAST_FAILURES);
});

test('tail: one huge interim (iOS 17 session) is cut too', () => {
    const interim = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(' ');
    const tail = liveTranscriptTail({ committed: 'before', interim }, 100);
    assert.equal(tail.committed, '');
    assert.ok(tail.interim.startsWith('…w'));
    assert.ok(tail.interim.length <= 101);
    assert.ok(interim.endsWith(tail.interim.slice(1)));
});
