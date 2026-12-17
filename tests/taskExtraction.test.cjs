const test = require('node:test');
const assert = require('node:assert/strict');
const {
    buildTaskExtractionPrompt,
    parseExtractedTasks,
    checklistTitlesFromMarkdown,
    isTaskInNote,
    tasksToChecklistMarkdown,
    taskToCalendarEvent,
    localDateString,
} = require('../.test-build/tasks/taskExtraction');

test('prompt carries the local date and weekday', () => {
    const prompt = buildTaskExtractionPrompt(new Date(2026, 8, 30, 23, 30));
    assert.ok(prompt.includes('Wednesday, 2026-09-30'));
});

test('parses fenced JSON, bare arrays and drops junk', () => {
    const raw = '```json\n{"tasks":[{"title":"- [ ] Book hotel","date":"2026-10-02","time":"9:05"},{"title":"book hotel"},{"title":""},{"title":"Call Anna","date":"2026-02-30","time":"10:00"},{"nope":1}]}\n```';
    const tasks = parseExtractedTasks(raw);
    assert.deepEqual(tasks.map((t) => [t.title, t.date, t.time]), [
        ['Book hotel', '2026-10-02', '09:05'],
        ['Call Anna', null, null],
    ]);
    assert.deepEqual(parseExtractedTasks('Sure! ["Buy milk", "Buy milk"]').map((t) => t.title), ['Buy milk']);
    assert.deepEqual(parseExtractedTasks('no json here'), []);
});

test('tasks already in the note checklist are recognised', () => {
    const existing = checklistTitlesFromMarkdown('# Plan\n- [ ] Купить молоко\n- [x] Book hotel — Oct 2\ntext');
    assert.ok(isTaskInNote({ title: 'купить молоко!' }, existing));
    assert.ok(isTaskInNote({ title: 'Book hotel' }, existing));
    assert.ok(!isTaskInNote({ title: 'Call Anna' }, existing));
    // A shorter or longer task is a different task.
    assert.ok(!isTaskInNote({ title: 'Book' }, existing));
    assert.ok(!isTaskInNote({ title: 'Купить молоко и хлеб' }, existing));
});

test('a task is recognised in an agent checklist line that puts the due date first', () => {
    // The agent writes "due — title", extraction strips the date from the title.
    const existing = checklistTitlesFromMarkdown([
        '- [ ] Tomorrow 9:00 — call Anna about the contract',
        '- [ ] Friday — buy milk, bread, and 2 lemons',
        '- [ ] Pay the electricity bill by December 1',
    ].join('\n'));
    assert.ok(isTaskInNote({ title: 'Call Anna about the contract' }, existing));
    assert.ok(isTaskInNote({ title: 'Buy milk' }, existing));
    assert.ok(isTaskInNote({ title: 'Buy 2 lemons' }, existing));
    assert.ok(isTaskInNote({ title: 'Pay the electricity bill' }, existing));
    assert.ok(!isTaskInNote({ title: 'Send the invoice to Boris' }, existing));
});

test('undated notes cannot acquire an invented model deadline or reminder time', () => {
    const now = new Date(2026, 9, 19, 2, 0);
    const raw = '{"tasks":[{"title":"Buy milk","date":"2026-10-19","time":"08:00"}]}';
    const [task] = parseExtractedTasks(raw, 'Buy milk.', now);
    assert.equal(task.date, null);
    assert.equal(task.time, null);
    assert.equal(tasksToChecklistMarkdown([task]), '- [ ] Buy milk');
    assert.equal(parseExtractedTasks(raw, 'Buy 19 bottles of milk for 8 dollars.', now)[0].date, null);
});

test('source deadlines retain supported dates and explicit times, but reject wrong resolutions', () => {
    const now = new Date(2026, 9, 19, 2, 0); // Monday
    const raw = (date, time = '15:00') => JSON.stringify({ tasks: [{ title: 'Call Anna', date, time }] });
    assert.equal(parseExtractedTasks(raw('2026-10-20'), 'Позвонить Анне завтра в 15:00.', now)[0].time, '15:00');
    assert.equal(parseExtractedTasks(raw('2026-10-20'), 'Позвонить Анне завтра.', now)[0].time, null);
    assert.equal(parseExtractedTasks(raw('2026-10-19'), 'Позвонить Анне завтра.', now)[0].date, null);
    assert.equal(parseExtractedTasks(raw('2026-10-23'), 'Call Anna on Friday at 15:00.', now)[0].date, '2026-10-23');
    assert.equal(parseExtractedTasks(raw('2026-10-20'), 'Call Anna the day after tomorrow.', now)[0].date, null);
    assert.equal(parseExtractedTasks(raw('2026-10-21'), 'Call Anna the day after tomorrow.', now)[0].date, '2026-10-21');
    assert.equal(parseExtractedTasks(raw('2026-10-23'), 'Позвонить 23.10.2026 в 15:00.', now)[0].date, '2026-10-23');
    assert.equal(parseExtractedTasks(raw('2026-10-23'), 'Call on 2026-10-23 at 15:00.', now)[0].date, '2026-10-23');
});

test('checklist markdown and calendar events', () => {
    const tasks = parseExtractedTasks('{"tasks":[{"title":"Ship v2","date":"2026-10-01","time":"14:00"},{"title":"Pack","date":"2026-10-03"},{"title":"Think"}]}');
    assert.equal(tasksToChecklistMarkdown(tasks), '- [ ] Ship v2 — 2026-10-01 14:00\n- [ ] Pack — 2026-10-03\n- [ ] Think');

    const timed = taskToCalendarEvent(tasks[0]);
    assert.equal(timed.allDay, false);
    assert.equal(timed.startDate.getHours(), 14);
    assert.equal(timed.endDate.getTime() - timed.startDate.getTime(), 3600000);

    const allDay = taskToCalendarEvent(tasks[1]);
    assert.equal(allDay.allDay, true);
    assert.equal(localDateString(allDay.startDate), '2026-10-03');

    const undated = taskToCalendarEvent(tasks[2], new Date(2026, 8, 30, 20, 0));
    assert.equal(localDateString(undated.startDate), '2026-10-01');
    assert.equal(undated.startDate.getHours(), 9);
});

test('google calendar fallback url', () => {
    const { googleCalendarUrl } = require('../.test-build/tasks/taskExtraction');
    const [timed, allDay] = parseExtractedTasks('{"tasks":[{"title":"Ship v2 & QA","date":"2026-10-01","time":"14:00"},{"title":"Pack","date":"2026-10-03"}]}');
    assert.equal(googleCalendarUrl(taskToCalendarEvent(timed)), 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=Ship%20v2%20%26%20QA&dates=20261001T140000/20261001T150000');
    assert.ok(googleCalendarUrl(taskToCalendarEvent(allDay), 'From note').endsWith('dates=20261003/20261004&details=From%20note'));
});

// Voice notes (Whisper) say times and dates the way people speak them; a
// correct model answer must not be thrown away by the source check.
const resolve = (source, date, time, now = new Date(2026, 11, 17, 10, 0) /* Thursday */) => {
    const [task] = parseExtractedTasks(JSON.stringify({ tasks: [{ title: source.split(' ').slice(0, 2).join(' '), date, time }] }), source, now);
    return [task.date, task.time];
};

test('12-hour and spoken times keep the time the note said', () => {
    assert.deepEqual(resolve('Call Anna on Tuesday at 3:30 PM.', '2026-12-22', '15:30'), ['2026-12-22', '15:30']);
    assert.deepEqual(resolve('Call Anna on Tuesday at 3:30 p.m.', '2026-12-22', '15:30'), ['2026-12-22', '15:30']);
    assert.deepEqual(resolve('Call Anna next Tuesday at 3 pm.', '2026-12-22', '15:00'), ['2026-12-22', '15:00']);
    assert.deepEqual(resolve('Call Anna tomorrow at 9:00am.', '2026-12-18', '09:00'), ['2026-12-18', '09:00']);
    assert.deepEqual(resolve('Call Anna tomorrow at 12:15 a.m.', '2026-12-18', '00:15'), ['2026-12-18', '00:15']);
    assert.deepEqual(resolve('Call Anna tomorrow at noon.', '2026-12-18', '12:00'), ['2026-12-18', '12:00']);
    assert.deepEqual(resolve("Call Anna tomorrow at 10 o'clock.", '2026-12-18', '10:00'), ['2026-12-18', '10:00']);
    assert.deepEqual(resolve('Позвонить Анне завтра в 5 вечера.', '2026-12-18', '17:00'), ['2026-12-18', '17:00']);
    assert.deepEqual(resolve('Позвонить Анне завтра в 9 утра.', '2026-12-18', '09:00'), ['2026-12-18', '09:00']);
    assert.deepEqual(resolve('Позвонить Анне завтра в 11 ночи.', '2026-12-18', '23:00'), ['2026-12-18', '23:00']);
    assert.deepEqual(resolve('Позвонить Анне завтра в 9 часов.', '2026-12-18', '09:00'), ['2026-12-18', '09:00']);
    assert.deepEqual(resolve('Позвонить Анне завтра в 17.30.', '2026-12-18', '17:30'), ['2026-12-18', '17:30']);
    // The 24-hour reading of "3:30 pm" and numbers that are not times stay rejected.
    assert.deepEqual(resolve('Call Anna on Tuesday at 3:30 PM.', '2026-12-22', '03:30'), ['2026-12-22', null]);
    assert.deepEqual(resolve('Купить завтра 2 литра молока.', '2026-12-18', '02:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Купить молоко завтра к 23.10.2026.', '2026-12-18', '23:10'), ['2026-12-18', null]);
});

test('"tonight", "завтрашний", month names and US dates keep the date the note said', () => {
    assert.deepEqual(resolve('Call Anna tonight.', '2026-12-17', null), ['2026-12-17', null]);
    assert.deepEqual(resolve('Call Anna this evening at 8 pm.', '2026-12-17', '20:00'), ['2026-12-17', '20:00']);
    assert.deepEqual(resolve('Завтрашний созвон перенести.', '2026-12-18', null), ['2026-12-18', null]);
    assert.deepEqual(resolve('Pay rent on December 31.', '2026-12-31', null), ['2026-12-31', null]);
    assert.deepEqual(resolve('Pay rent on January 2nd.', '2027-01-02', null), ['2027-01-02', null]);
    assert.deepEqual(resolve('Pay rent on the 2nd of January 2027.', '2027-01-02', null), ['2027-01-02', null]);
    assert.deepEqual(resolve('Оплатить аренду 31 декабря.', '2026-12-31', null), ['2026-12-31', null]);
    assert.deepEqual(resolve('Оплатить аренду 5 мая 2027 года.', '2027-05-05', null), ['2027-05-05', null]);
    assert.deepEqual(resolve('Pay rent on 1/2/2027.', '2027-01-02', null), ['2027-01-02', null]);
    // A year-less date that already passed means next year, not the past.
    assert.deepEqual(resolve('Оплатить аренду 3 декабря.', '2026-12-03', null), [null, null]);
    assert.deepEqual(resolve('Оплатить аренду 3 декабря.', '2027-12-03', null), ['2027-12-03', null]);
    assert.deepEqual(resolve('Pay rent on December 31.', '2026-12-30', null), [null, null]);
});
