const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
    NOT_FOUND_MARKER,
    LOCAL_ASK_SYSTEM_PROMPT,
    buildLocalAskPrompt,
    parseLocalAskAnswer,
    streamingAnswerPreview,
    isBroadQuestion,
    canTellNoMatch,
    planLocalAsk,
    usesFragmentsOnly,
    askFragments,
} = require('../.test-build/localAsk/localAsk');

// 10 realistic RU/EN notes and 20 reference questions with the note that answers each
// (null: the answer is in no note, the model must not be asked to make one up).
const evalSet = require('./fixtures/askNotesEval.json');

test('the model saying NOT_FOUND becomes "not found", in any wrapping', () => {
    for (const raw of ['NOT_FOUND', ' NOT_FOUND.', '`NOT_FOUND`', '**NOT_FOUND**', 'not found', 'NOT_FOUND\nThe notes do not say.', '"NOT_FOUND" [1]']) {
        assert.deepEqual(parseLocalAskAnswer(raw), { notFound: true, text: '' }, raw);
    }
});

test('a real answer is kept; a stray marker after it is dropped', () => {
    assert.deepEqual(parseLocalAskAnswer('На 22 декабря [1].'), { notFound: false, text: 'На 22 декабря [1].' });
    assert.deepEqual(parseLocalAskAnswer('Олег [1]. NOT_FOUND'), { notFound: false, text: 'Олег [1].' });
    assert.deepEqual(parseLocalAskAnswer(''), { notFound: false, text: '' });
    // The words "not found" inside an answer are not the marker.
    assert.equal(parseLocalAskAnswer('The charger was not found in the car [2].').notFound, false);
});

test('a marker being streamed is not shown token by token', () => {
    for (const partial of ['N', 'NOT', 'NOT_', 'NOT_FO', 'NOT_FOUND', '`NOT', 'NOT_FOUND.']) {
        assert.equal(streamingAnswerPreview(partial), '', partial);
    }
    assert.equal(streamingAnswerPreview('На 22'), 'На 22');
    assert.equal(streamingAnswerPreview('No, the same plug [1]'), 'No, the same plug [1]');
});

test('the on-device Ask prompt asks for the question language and the marker', () => {
    assert.ok(LOCAL_ASK_SYSTEM_PROMPT.includes('language of the question'));
    assert.ok(!/same language as the note/i.test(LOCAL_ASK_SYSTEM_PROMPT));
    assert.ok(LOCAL_ASK_SYSTEM_PROMPT.includes(`exactly ${NOT_FOUND_MARKER}`));
    const prompt = buildLocalAskPrompt('  Кто отвечает за релиз? ', '[1] Встреча\nОтвечает Олег');
    assert.ok(prompt.startsWith('Notes:\n[1] Встреча'));
    assert.ok(prompt.endsWith('Question: Кто отвечает за релиз?'));
});

test('reference set: the expected note is among the excerpts, the trap skips the model', () => {
    for (const { q, note } of evalSet.questions) {
        const plan = planLocalAsk(evalSet.notes, q);
        if (note === null) {
            assert.equal(plan.kind, 'not-found', q);
            assert.deepEqual(plan.sources, []);
            continue;
        }
        assert.equal(plan.kind, 'answer', q);
        assert.ok(plan.sources.some((source) => source.id === note), `${q} -> ${plan.sources.map((s) => s.id)}`);
        assert.ok(plan.sources.length <= 4);
        plan.sources.forEach((source, index) => assert.equal(source.index, index + 1));
    }
});

test('a narrow question gets only notes that share a word with it', () => {
    const plan = planLocalAsk(evalSet.notes, 'Какой номер брони отеля?');
    assert.deepEqual(plan.sources.map((source) => source.id), ['n3']);
    // A Russian question finds the English note ("Кате" -> "Kate", "менторы" -> "mentor").
    assert.deepEqual(planLocalAsk(evalSet.notes, 'Кого я предложил Кате в менторы?').sources.map((s) => s.id), ['n7']);
});

test('broad questions, summaries and unsplittable scripts still run the model', () => {
    const notes = [{ id: 'x', title: 'Groceries', text: 'milk, bread', updatedAt: '2026-12-01' }];
    const locales = fs.readdirSync(path.join(__dirname, '../src/i18n/locales'));
    for (const file of locales) {
        const ask = require(`../src/i18n/locales/${file}`).ask;
        for (const key of ['example1', 'example2', 'example3']) {
            const plan = planLocalAsk(notes, ask[key]);
            assert.equal(plan.kind, 'answer', `${file} ${key}: ${ask[key]}`);
            assert.equal(plan.sources.length, 1);
        }
    }
    assert.equal(isBroadQuestion('What should I buy?'), true);
    assert.equal(isBroadQuestion('Какой пароль от Wi-Fi?'), false);
    assert.equal(canTellNoMatch('我妈妈的生日是哪天'), false);
    assert.equal(planLocalAsk(notes, '我妈妈的生日是哪天').kind, 'answer');
    // The weekly summary reads recent notes whatever it is called.
    assert.equal(planLocalAsk(notes, 'zebra quantum').kind, 'not-found');
    assert.equal(planLocalAsk(notes, 'zebra quantum', { recentOnly: true }).kind, 'answer');
    assert.equal(planLocalAsk([], 'zebra').kind, 'no-notes');
});

test('the smallest model shows passages instead of answering', () => {
    assert.equal(usesFragmentsOnly('qwen3.5-0.8b'), true);
    assert.equal(usesFragmentsOnly('qwen3.5-2b'), false);
    assert.equal(usesFragmentsOnly(null), false);
    const long = `${'Разное. '.repeat(80)}Отвечает за релиз Олег. ${'Ещё. '.repeat(80)}`;
    const [fragment] = askFragments([{ index: 1, id: 'a', title: 'Встреча', excerpt: long, matched: true }], 'Кто отвечает за релиз?');
    assert.ok(fragment.text.includes('Отвечает за релиз Олег'));
    assert.ok(fragment.text.length <= 290);
});
