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

test('hours said as words keep their time', () => {
    assert.deepEqual(resolve('Позвонить Анне завтра в пять вечера.', '2026-12-18', '17:00'), ['2026-12-18', '17:00']);
    assert.deepEqual(resolve('Позвонить Анне завтра в девять утра.', '2026-12-18', '09:00'), ['2026-12-18', '09:00']);
    assert.deepEqual(resolve('Позвонить Анне завтра в двенадцать.', '2026-12-18', '12:00'), ['2026-12-18', '12:00']);
    assert.deepEqual(resolve('Позвонить Анне завтра к пяти часам.', '2026-12-18', '17:00'), ['2026-12-18', '17:00']);
    assert.deepEqual(resolve('Позвонить Анне завтра в час дня.', '2026-12-18', '13:00'), ['2026-12-18', '13:00']);
    assert.deepEqual(resolve('Call Anna tomorrow at nine.', '2026-12-18', '09:00'), ['2026-12-18', '09:00']);
    assert.deepEqual(resolve('Call Anna tomorrow at nine.', '2026-12-18', '21:00'), ['2026-12-18', '21:00']);
    assert.deepEqual(resolve('Call Anna tomorrow at five pm.', '2026-12-18', '17:00'), ['2026-12-18', '17:00']);
    assert.deepEqual(resolve('Call Anna tomorrow at eleven thirty.', '2026-12-18', '11:30'), ['2026-12-18', '11:30']);
    assert.deepEqual(resolve('Call Anna tomorrow at eleven thirty.', '2026-12-18', '23:30'), ['2026-12-18', '23:30']);
    assert.deepEqual(resolve('Call Anna tomorrow at half past five in the evening.', '2026-12-18', '17:30'), ['2026-12-18', '17:30']);
    assert.deepEqual(resolve('Call Anna tomorrow at a quarter to six pm.', '2026-12-18', '17:45'), ['2026-12-18', '17:45']);
    assert.deepEqual(resolve('Позвонить Анне завтра в пол шестого вечера.', '2026-12-18', '17:30'), ['2026-12-18', '17:30']);
    assert.deepEqual(resolve('Позвонить Анне завтра в полшестого.', '2026-12-18', '17:30'), ['2026-12-18', '17:30']);
    assert.deepEqual(resolve('Позвонить Анне завтра в девять сорок пять.', '2026-12-18', '09:45'), ['2026-12-18', '09:45']);
    assert.deepEqual(resolve('Позвонить Анне завтра без четверти шесть.', '2026-12-18', '17:45'), ['2026-12-18', '17:45']);
    // The wrong half of the day and amounts said as words stay rejected.
    assert.deepEqual(resolve('Позвонить Анне завтра в пять вечера.', '2026-12-18', '05:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Позвонить Анне завтра в девять утра.', '2026-12-18', '21:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Call Anna tomorrow at half past five.', '2026-12-18', '05:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Купить завтра два литра молока.', '2026-12-18', '02:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Купить завтра пять яблок и три груши.', '2026-12-18', '17:00'), ['2026-12-18', null]);
});

test('dates said as words keep their date', () => {
    assert.deepEqual(resolve('Оплатить аренду второго января.', '2027-01-02', null), ['2027-01-02', null]);
    assert.deepEqual(resolve('Оплатить аренду двадцать пятого декабря.', '2026-12-25', null), ['2026-12-25', null]);
    assert.deepEqual(resolve('Оплатить аренду тридцать первого декабря в пять вечера.', '2026-12-31', '17:00'), ['2026-12-31', '17:00']);
    assert.deepEqual(resolve('Оплатить аренду третьего января.', '2027-01-03', null), ['2027-01-03', null]);
    assert.deepEqual(resolve('Pay rent on the second of January.', '2027-01-02', null), ['2027-01-02', null]);
    assert.deepEqual(resolve('Pay rent on January second.', '2027-01-02', null), ['2027-01-02', null]);
    assert.deepEqual(resolve('Pay rent on December twenty-fifth.', '2026-12-25', null), ['2026-12-25', null]);
    // A different day than the one said is still rejected.
    assert.deepEqual(resolve('Оплатить аренду второго января.', '2027-01-03', null), [null, null]);
    assert.deepEqual(resolve('Pay rent on January second.', '2027-01-20', null), [null, null]);
    // "до второго числа" names no month.
    assert.deepEqual(resolve('Оплатить аренду до второго числа.', '2027-01-02', null), [null, null]);
});

test('"через 3 дня", "in 2 hours" and "через неделю" are counted from now', () => {
    // now: Thursday 2026-12-17 10:00
    assert.deepEqual(resolve('Позвонить Анне через три дня.', '2026-12-20', null), ['2026-12-20', null]);
    assert.deepEqual(resolve('Позвонить Анне через 3 дня.', '2026-12-21', null), [null, null]);
    assert.deepEqual(resolve('Позвонить Анне через неделю.', '2026-12-24', null), ['2026-12-24', null]);
    assert.deepEqual(resolve('Позвонить Анне через две недели.', '2026-12-31', null), ['2026-12-31', null]);
    assert.deepEqual(resolve('Позвонить Анне через день.', '2026-12-18', null), ['2026-12-18', null]);
    assert.deepEqual(resolve('Call Anna in three days.', '2026-12-20', null), ['2026-12-20', null]);
    assert.deepEqual(resolve('Call Anna in a week.', '2026-12-24', null), ['2026-12-24', null]);
    assert.deepEqual(resolve('Call Anna in a month.', '2027-01-17', null), ['2027-01-17', null]);
    assert.deepEqual(resolve('Позвонить Анне через два часа.', '2026-12-17', '12:00'), ['2026-12-17', '12:00']);
    assert.deepEqual(resolve('Позвонить Анне через полчаса.', '2026-12-17', '10:30'), ['2026-12-17', '10:30']);
    assert.deepEqual(resolve('Позвонить Анне через полтора часа.', '2026-12-17', '11:30'), ['2026-12-17', '11:30']);
    assert.deepEqual(resolve('Call Anna in 2 hours.', '2026-12-17', '12:10'), ['2026-12-17', '12:10']);
    assert.deepEqual(resolve('Call Anna in an hour.', '2026-12-17', '11:00'), ['2026-12-17', '11:00']);
    assert.deepEqual(resolve('Call Anna in half an hour.', '2026-12-17', '10:30'), ['2026-12-17', '10:30']);
    // Late in the evening "in 3 hours" is tomorrow.
    const late = new Date(2026, 11, 17, 22, 30);
    assert.deepEqual(resolve('Call Anna in 3 hours.', '2026-12-18', '01:30', late), ['2026-12-18', '01:30']);
    assert.deepEqual(resolve('Call Anna in 3 hours.', '2026-12-17', '01:30', late), [null, null]);
    // Off by more than 15 minutes, or a duration read as a clock time.
    assert.deepEqual(resolve('Call Anna in 2 hours.', '2026-12-17', '12:30'), ['2026-12-17', null]);
    assert.deepEqual(resolve('Позвонить Анне через 3 дня.', '2026-12-20', '15:00'), ['2026-12-20', null]);
    assert.deepEqual(resolve('Позвонить Анне через 2 часа.', '2026-12-17', '14:00'), ['2026-12-17', null]);
    assert.deepEqual(resolve('Сегодня потратить 2 часа на отчёт.', '2026-12-17', '14:00'), ['2026-12-17', null]);
    assert.deepEqual(resolve('Сегодня забронировать отель на 3 ночи.', '2026-12-17', '03:00'), ['2026-12-17', null]);
});

test('weeks and weekends accept any day of the period said', () => {
    // now: Thursday 2026-12-17; next week is Mon 21 – Sun 27.
    assert.deepEqual(resolve('Позвонить Анне на следующей неделе.', '2026-12-21', null), ['2026-12-21', null]);
    assert.deepEqual(resolve('Call Anna next week.', '2026-12-27', null), ['2026-12-27', null]);
    assert.deepEqual(resolve('Call Anna next week.', '2026-12-20', null), [null, null]);
    assert.deepEqual(resolve('Call Anna next week.', '2026-12-28', null), [null, null]);
    assert.deepEqual(resolve('Сделать отчёт до конца недели.', '2026-12-18', null), ['2026-12-18', null]);
    assert.deepEqual(resolve('Сделать отчёт до конца недели.', '2026-12-20', null), ['2026-12-20', null]);
    assert.deepEqual(resolve('Сделать отчёт до конца недели.', '2026-12-21', null), [null, null]);
    assert.deepEqual(resolve('Finish the report by the end of the week.', '2026-12-18', null), ['2026-12-18', null]);
    assert.deepEqual(resolve('Finish the report by Friday.', '2026-12-18', null), ['2026-12-18', null]);
    assert.deepEqual(resolve('Помыть машину в выходные.', '2026-12-19', null), ['2026-12-19', null]);
    assert.deepEqual(resolve('Помыть машину на выходных.', '2026-12-20', null), ['2026-12-20', null]);
    assert.deepEqual(resolve('Wash the car this weekend.', '2026-12-18', null), [null, null]);
    assert.deepEqual(resolve('Wash the car this weekend.', '2026-12-26', null), [null, null]);
    assert.deepEqual(resolve('Wash the car next weekend.', '2026-12-26', null), ['2026-12-26', null]);
    // On a Sunday "the weekend" is today or the next one.
    const sunday = new Date(2026, 11, 20, 9, 0);
    assert.deepEqual(resolve('Wash the car this weekend.', '2026-12-20', null, sunday), ['2026-12-20', null]);
    assert.deepEqual(resolve('Wash the car this weekend.', '2026-12-26', null, sunday), ['2026-12-26', null]);
    assert.deepEqual(resolve('Wash the car this weekend.', '2026-12-19', null, sunday), [null, null]);
});

test('a bare hour after "at"/"в" is morning or evening unless the note says which', () => {
    assert.deepEqual(resolve('Call Anna tomorrow at 9.', '2026-12-18', '09:00'), ['2026-12-18', '09:00']);
    assert.deepEqual(resolve('Call Anna tomorrow at 9.', '2026-12-18', '21:00'), ['2026-12-18', '21:00']);
    assert.deepEqual(resolve('Call Anna tonight at 8.', '2026-12-17', '20:00'), ['2026-12-17', '20:00']);
    assert.deepEqual(resolve('Call Anna tonight at 8.', '2026-12-17', '08:00'), ['2026-12-17', null]);
    assert.deepEqual(resolve('Call Anna tomorrow morning at 8.', '2026-12-18', '20:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Завтра в 8 позвонить Анне.', '2026-12-18', '08:00'), ['2026-12-18', '08:00']);
    assert.deepEqual(resolve('Завтра в 8 позвонить Анне.', '2026-12-18', '20:00'), ['2026-12-18', '20:00']);
    assert.deepEqual(resolve('Сегодня вечером в 8 позвонить Анне.', '2026-12-17', '08:00'), ['2026-12-17', null]);
    assert.deepEqual(resolve('Завтра в 15 позвонить Анне.', '2026-12-18', '15:00'), ['2026-12-18', '15:00']);
    assert.deepEqual(resolve('Call Anna tomorrow at 5:30.', '2026-12-18', '17:30'), ['2026-12-18', '17:30']);
    // Numbers that count things, or a bare number without "at"/"в".
    assert.deepEqual(resolve('Завтра зайти в 2 магазина.', '2026-12-18', '14:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Оплатить счёт к 5 числу, завтра.', '2026-12-18', '05:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Купить завтра 3 яблока.', '2026-12-18', '15:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Call Anna tomorrow, room 9.', '2026-12-18', '09:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Отправить отчёт до 2-го января.', '2027-01-02', '14:00'), ['2027-01-02', null]);
});

test('midnight is 00:00 of the next day', () => {
    assert.deepEqual(resolve('Отправить отчёт в полночь.', '2026-12-18', '00:00'), ['2026-12-18', '00:00']);
    assert.deepEqual(resolve('Submit the report tonight at midnight.', '2026-12-18', '00:00'), ['2026-12-18', '00:00']);
    assert.deepEqual(resolve('Submit the report on Friday at midnight.', '2026-12-19', '00:00'), ['2026-12-19', '00:00']);
    assert.deepEqual(resolve('Submit the report on Friday at midnight.', '2026-12-18', '00:00'), ['2026-12-18', '00:00']);
    // Only for 00:00, and only a day after something the note said.
    assert.deepEqual(resolve('Отправить отчёт в полночь.', '2026-12-19', '00:00'), [null, null]);
    assert.deepEqual(resolve('Отправить отчёт в полночь.', '2026-12-18', '09:00'), [null, null]);
    assert.deepEqual(resolve('Submit the report on Friday.', '2026-12-19', '00:00'), [null, null]);
});

// Review of fix/auto-task-extraction: when in doubt the due time is dropped.
test('morning/evening words of another clause do not decide a bare hour', () => {
    const source = 'Завтра в 9 позвонить врачу, а вечером купить хлеб.';
    assert.deepEqual(resolve(source, '2026-12-18', '09:00'), ['2026-12-18', '09:00']);
    assert.deepEqual(resolve('Tomorrow at 9 call the doctor, and in the evening buy bread.', '2026-12-18', '09:00'), ['2026-12-18', '09:00']);
    // Within one clause the word still decides.
    assert.deepEqual(resolve('Завтра вечером в 9 позвонить врачу.', '2026-12-18', '09:00'), ['2026-12-18', null]);
});

test('"в 12 часов" is noon, not midnight of the next day', () => {
    assert.deepEqual(resolve('Завтра в 12 часов позвонить маме.', '2026-12-18', '12:00'), ['2026-12-18', '12:00']);
    assert.deepEqual(resolve('Завтра в 12 часов позвонить маме.', '2026-12-18', '00:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Завтра в 12 часов позвонить маме.', '2026-12-19', '00:00'), [null, null]);
    assert.deepEqual(resolve("Call mom tomorrow at 12 o'clock.", '2026-12-18', '00:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Позвонить Анне завтра в 9 часов.', '2026-12-18', '21:00'), ['2026-12-18', '21:00']);
});

test('prices and day.month numbers are not dotted times', () => {
    assert.deepEqual(resolve('Купить молоко завтра за 9.50', '2026-12-18', '09:50'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Купить молоко 12.05 завтра', '2026-12-18', '12:05'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Позвонить Анне завтра в 9.05.', '2026-12-18', '09:05'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Позвонить Анне завтра в 17.30.', '2026-12-18', '17:30'), ['2026-12-18', '17:30']);
    assert.deepEqual(resolve('Позвонить Анне завтра в 9:05.', '2026-12-18', '09:05'), ['2026-12-18', '09:05']);
});

test('"полдня" and "полдник" are not noon', () => {
    assert.deepEqual(resolve('Сегодня потратил полдня, завтра позвонить маме.', '2026-12-18', '12:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Завтра после полдника позвонить маме.', '2026-12-18', '12:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Завтра после полудня позвонить маме.', '2026-12-18', '12:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Позвонить маме завтра в полдень.', '2026-12-18', '12:00'), ['2026-12-18', '12:00']);
    assert.deepEqual(resolve('Сдать отчёт завтра до полудня.', '2026-12-18', '12:00'), ['2026-12-18', '12:00']);
});

test('past periods, "one or two" and "am I" give no due date or time', () => {
    assert.deepEqual(resolve('Last weekend I forgot, call mom.', '2026-12-19', null), [null, null]);
    assert.deepEqual(resolve('В прошлые выходные забыл, позвонить маме.', '2026-12-19', null), [null, null]);
    assert.deepEqual(resolve('Last Friday I forgot, call mom.', '2026-12-18', null), [null, null]);
    assert.deepEqual(resolve('В прошлую пятницу забыл, позвонить маме.', '2026-12-18', null), [null, null]);
    assert.deepEqual(resolve('Call mom by one or two tomorrow.', '2026-12-18', '13:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Call mom tomorrow, 3 am I right?', '2026-12-18', '03:00'), ['2026-12-18', null]);
    assert.deepEqual(resolve('Call mom tomorrow at 3 am.', '2026-12-18', '03:00'), ['2026-12-18', '03:00']);
    assert.deepEqual(resolve('Call mom this weekend.', '2026-12-19', null), ['2026-12-19', null]);
});

test('"in a month" from the 31st is the last day of a shorter month', () => {
    const jan31 = new Date(2027, 0, 31, 10, 0);
    assert.deepEqual(resolve('Call Anna in a month.', '2027-02-28', null, jan31), ['2027-02-28', null]);
    assert.deepEqual(resolve('Call Anna in a month.', '2027-03-03', null, jan31), [null, null]);
    assert.deepEqual(resolve('Позвонить Анне через месяц.', '2027-02-28', null, jan31), ['2027-02-28', null]);
});

test('long runs of spaces do not make the check slow', () => {
    for (const source of [`Позвонить через${' '.repeat(20000)}завтра`, `Call in${' '.repeat(20000)}tomorrow`, `Позвонить в${' '.repeat(20000)}9`]) {
        const started = Date.now();
        resolve(source, '2026-12-18', '09:00');
        assert.ok(Date.now() - started < 300, `${Date.now() - started} ms`);
    }
});

test('an English verb after a bare hour keeps the time', () => {
    assert.deepEqual(resolve('Tomorrow at 8 call the dentist.', '2026-12-18', '08:00'), ['2026-12-18', '08:00']);
    assert.deepEqual(resolve('Tomorrow at 8 call the dentist.', '2026-12-18', '20:00'), ['2026-12-18', '20:00']);
    assert.deepEqual(resolve('Tomorrow buy 3 books.', '2026-12-18', '15:00'), ['2026-12-18', null]);
});

test('a clause break near the start of the note bounds the context', () => {
    assert.deepEqual(resolve('Утром купить хлеб. Завтра в 9 позвонить.', '2026-12-18', '21:00'), ['2026-12-18', '21:00']);
});
