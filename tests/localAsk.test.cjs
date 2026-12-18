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
    questionLanguage,
    buildLocalAskSystemPrompt,
    buildLocalAskPromptFor,
    isTaskQuestion,
    openTasksOf,
    planOpenTasks,
    formatOpenTasksAnswer,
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
        assert.ok(plan.kind === 'answer' || plan.kind === 'tasks', q);
        assert.ok(plan.sources.some((source) => source.id === note), `${q} -> ${plan.sources.map((s) => s.id)}`);
        assert.ok(plan.sources.length <= (plan.kind === 'tasks' ? 8 : 4));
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
            // No open tasks in these notes: "Which tasks are still open?" reads them with the model.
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

test('the question language is told from its script and frequent words', () => {
    const cases = {
        'Какие задачи ещё не сделаны?': 'ru',
        'Кого я предложил Kate в менторы?': 'ru',
        'Когда день рождения тёщи?': 'ru',
        'When is Kate\'s performance review?': 'en',
        'Do I have a meeting today?': 'en',
        'Which tasks are still open?': 'en',
        'Welche Aufgaben sind noch offen?': 'de',
        '¿Qué tareas siguen pendientes?': 'es',
        'Quelles tâches restent à faire ?': 'fr',
        'Quais tarefas ainda estão abertas?': 'pt',
        'ما المهام التي لم تُنجز بعد؟': 'ar',
        'कौन से काम अभी बाकी हैं?': 'hi',
        'まだ終わっていないタスクは？': 'ja',
        '哪些任务还没完成？': 'zh',
        '': 'en',
    };
    for (const [question, language] of Object.entries(cases)) assert.equal(questionLanguage(question), language, question);
    // Every locale's example questions are recognised as that locale.
    const dir = path.join(__dirname, '../src/i18n/locales');
    for (const file of fs.readdirSync(dir)) {
        const ask = require(path.join(dir, file)).ask;
        assert.equal(questionLanguage(ask.example3), file.replace('.json', ''), `${file}: ${ask.example3}`);
    }
});

test('the prompt names the reply language and ends with a reminder in it', () => {
    assert.ok(buildLocalAskSystemPrompt('ru').includes('write the whole answer in Russian'));
    const prompt = buildLocalAskPromptFor('Какие задачи ещё не сделаны?', '[1] Банк\nПозвонить в банк', 'ru');
    assert.ok(prompt.startsWith('Notes:\n[1] Банк'));
    assert.ok(prompt.includes('Question: Какие задачи ещё не сделаны?'));
    assert.ok(prompt.endsWith('Ответь на русском языке.'));
    assert.ok(buildLocalAskPromptFor('When?', '[1] x', 'en').endsWith('Answer in English.'));
});

test('task questions are recognised in every app language', () => {
    const dir = path.join(__dirname, '../src/i18n/locales');
    for (const file of fs.readdirSync(dir)) {
        const ask = require(path.join(dir, file)).ask;
        assert.equal(isTaskQuestion(ask.example3), true, `${file}: ${ask.example3}`);
        assert.equal(isTaskQuestion(ask.example1), false, `${file}: ${ask.example1}`);
    }
    for (const q of ['Какие задачи ещё не сделаны?', 'Что мне надо сделать?', 'What is still on my to-do list?', 'Какие дела остались?']) {
        assert.equal(isTaskQuestion(q), true, q);
    }
    for (const q of ['Какой пароль от Wi-Fi?', 'Кто отвечает за релиз?', 'What did I do on Monday?']) {
        assert.equal(isTaskQuestion(q), false, q);
    }
});

test('open tasks: unchecked items, TODO lines, and one-line notes that are a task', () => {
    const note = (title, text) => ({ id: title, title, text, updatedAt: '2026-12-01' });
    assert.deepEqual(openTasksOf(note('Покупки', '- [ ] молоко\n- [x] яйца\n* [ ] хлеб\n☐ кофе\n☑ чай')), ['молоко', 'хлеб', 'кофе']);
    assert.deepEqual(openTasksOf(note('Всё куплено', '- [x] молоко')), []);
    assert.deepEqual(openTasksOf(note('Work', 'Sync went fine.\nTODO: send the slides to Anna')), ['send the slides to Anna']);
    assert.deepEqual(openTasksOf(note('Позвонить в банк до пятницы', 'Позвонить в банк до пятницы')), ['Позвонить в банк до пятницы']);
    assert.deepEqual(openTasksOf(note('Call the plumber', '')), ['Call the plumber']);
    assert.deepEqual(openTasksOf(note('Не забыть', 'Не забыть зонт')), ['Не забыть зонт']);
    // Facts and notes of several sentences are not tasks.
    for (const text of ['Пароль Wi-Fi записан в синем блокноте', 'Предложил Kate в менторы Ивана', 'Новости проекта', 'Позвонить маме. Потом купить торт. Потом всё.']) {
        assert.deepEqual(openTasksOf(note(text, text)), [], text);
    }
});

test('"Which tasks are not done?" lists every open task with its note, no model', () => {
    // The notes of the APK check: two one-line tasks among facts, all in Russian.
    const notes = [
        { id: 'bank', title: 'Позвонить в банк до пятницы', text: 'Позвонить в банк до пятницы', updatedAt: '2026-12-18T03:00:00Z' },
        { id: 'milk', title: 'Купить молоко и хлеб', text: 'Купить молоко и хлеб', updatedAt: '2026-12-18T02:00:00Z' },
        { id: 'wifi', title: 'Пароль Wi-Fi записан в синем блокноте', text: 'Пароль Wi-Fi записан в синем блокноте', updatedAt: '2026-12-18T01:00:00Z' },
        { id: 'kate', title: 'Предложил Kate в менторы Ивана', text: 'Предложил Kate в менторы Ивана', updatedAt: '2026-12-18T00:00:00Z' },
    ];
    const plan = planLocalAsk(notes, 'Какие задачи ещё не сделаны?');
    assert.equal(plan.kind, 'tasks');
    assert.deepEqual(plan.sources.map((source) => source.id), ['bank', 'milk']);
    assert.deepEqual(plan.tasks, [{ text: 'Позвонить в банк до пятницы', source: 1 }, { text: 'Купить молоко и хлеб', source: 2 }]);
    assert.equal(
        formatOpenTasksAnswer('Незакрытые задачи в заметках:', plan.tasks),
        'Незакрытые задачи в заметках:\n\n- Позвонить в банк до пятницы [1]\n- Купить молоко и хлеб [2]',
    );
    // The weekly summary is not a task list.
    assert.equal(planLocalAsk(notes, 'Какие задачи ещё не сделаны?', { recentOnly: true }).kind, 'answer');
});

test('a task question with a topic lists only that topic; none to list runs the model', () => {
    const launch = planOpenTasks(evalSet.notes, 'Какие задачи по запуску ещё не сделаны?');
    assert.deepEqual(launch.sources.map((source) => source.id), ['n1']);
    assert.deepEqual(launch.tasks.map((task) => task.text), ['Обновить скриншоты в магазине', 'Написать письмо бета-тестерам']);
    const all = planOpenTasks(evalSet.notes, 'Which tasks are still open?');
    assert.ok(all.sources.some((source) => source.id === 'n1'));
    assert.ok(all.sources.some((source) => source.id === 'n2'));
    assert.ok(!all.tasks.some((task) => task.text === 'яйца'));
    all.sources.forEach((source, index) => assert.equal(source.index, index + 1));
    // A topic no task note mentions, or notes without tasks: the model reads the notes.
    assert.equal(planOpenTasks(evalSet.notes, 'Какие задачи по ремонту крыши?'), null);
    assert.equal(planOpenTasks([{ id: 'x', title: 'Groceries', text: 'milk, bread' }], 'Which tasks are open?'), null);
    assert.equal(planOpenTasks(evalSet.notes, 'Какой пароль от Wi-Fi?'), null);
});
