// When a task reminder rings. Runs in a fixed zone with DST so the clock
// changes are covered wherever the tests run; other zones in a child process.
process.env.TZ = 'Europe/Berlin';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { reminderDateFor, DEFAULT_REMINDER_HOUR } = require('../.test-build/tasks/taskReminders');

const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const local = (date) => date && [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()];
const NOW = at(2026, 12, 18, 7, 0); // Friday morning

test('a date without a time rings at 9:00, not midnight', () => {
    assert.equal(DEFAULT_REMINDER_HOUR, 9);
    for (const time of [null, undefined, '', '   ']) {
        assert.deepEqual(local(reminderDateFor('2026-12-20', time, NOW)), [2026, 12, 20, 9, 0], String(time));
    }
    assert.deepEqual(local(reminderDateFor('2026-12-18', null, NOW)), [2026, 12, 18, 9, 0]);
});

test('a stated time is used as is, 24-hour HH:MM as extraction stores it', () => {
    assert.deepEqual(local(reminderDateFor('2026-12-20', '17:30', NOW)), [2026, 12, 20, 17, 30]);
    assert.deepEqual(local(reminderDateFor('2026-12-20', '05:00', NOW)), [2026, 12, 20, 5, 0]);
    assert.deepEqual(local(reminderDateFor('2026-12-20', '5:07', NOW)), [2026, 12, 20, 5, 7]);
    assert.deepEqual(local(reminderDateFor('2026-12-20', '00:00', NOW)), [2026, 12, 20, 0, 0]);
    assert.deepEqual(local(reminderDateFor('2026-12-20', '23:59', NOW)), [2026, 12, 20, 23, 59]);
    // An explicit time that has passed stays in the past: the caller says so.
    assert.deepEqual(local(reminderDateFor('2026-12-18', '06:00', NOW)), [2026, 12, 18, 6, 0]);
});

test('a time that is not HH:MM falls back to the 9:00 rule instead of midnight', () => {
    for (const time of ['5 PM', 'в 5', 'утром', '24:00', '12:60', ':30', '17']) {
        assert.deepEqual(local(reminderDateFor('2026-12-20', time, NOW)), [2026, 12, 20, 9, 0], time);
    }
});

test('dates that are not calendar days are invalid', () => {
    for (const date of ['', '2026-02-30', '2026-13-01', '2026-00-10', '20.12.2026', '2026-12-20T09:00', 'tomorrow']) {
        assert.equal(reminderDateFor(date, null, NOW), null, date);
    }
    assert.deepEqual(local(reminderDateFor(' 2026-12-20 ', null, NOW)), [2026, 12, 20, 9, 0]);
});

test('due today after 9:00: an hour from now, rounded to 5 minutes', () => {
    assert.deepEqual(local(reminderDateFor('2026-12-18', null, at(2026, 12, 18, 14, 3))), [2026, 12, 18, 15, 5]);
    assert.deepEqual(local(reminderDateFor('2026-12-18', '', at(2026, 12, 18, 9, 0))), [2026, 12, 18, 10, 0]);
    assert.deepEqual(local(reminderDateFor('2026-12-18', null, at(2026, 12, 18, 22, 55))), [2026, 12, 18, 23, 55]);
    // Just before 9:00 but inside the 30 s lead: also an hour later, not a refusal.
    assert.deepEqual(local(reminderDateFor('2026-12-18', null, at(2026, 12, 18, 9, 0) - 10_000)), [2026, 12, 18, 10, 0]);
});

test('due today, too late for an hour more, or an earlier day: 9:00 in the past', () => {
    const late = reminderDateFor('2026-12-18', null, at(2026, 12, 18, 23, 10));
    assert.deepEqual(local(late), [2026, 12, 18, 9, 0]);
    const yesterday = reminderDateFor('2026-12-17', null, at(2026, 12, 18, 14, 0));
    assert.deepEqual(local(yesterday), [2026, 12, 17, 9, 0]);
    assert.ok(yesterday.getTime() < at(2026, 12, 18, 14, 0));
});

test('daylight saving days keep 9:00 local', () => {
    // Berlin: 2026-03-29 02:00 -> 03:00, 2026-10-25 03:00 -> 02:00.
    const spring = reminderDateFor('2026-03-29', null, at(2026, 3, 28, 12));
    assert.deepEqual(local(spring), [2026, 3, 29, 9, 0]);
    assert.equal(spring.getTime() - at(2026, 3, 28, 9), 23 * 3600_000);
    const autumn = reminderDateFor('2026-10-25', null, at(2026, 10, 24, 12));
    assert.deepEqual(local(autumn), [2026, 10, 25, 9, 0]);
    assert.equal(autumn.getTime() - at(2026, 10, 24, 9), 25 * 3600_000);
    // A time inside the skipped hour lands right after it, on the same day.
    assert.deepEqual(local(reminderDateFor('2026-03-29', '02:30', at(2026, 3, 28, 12))), [2026, 3, 29, 3, 30]);
    // After 9:00 on the clock-change day, "an hour from now" is an hour of real time.
    assert.deepEqual(local(reminderDateFor('2026-03-29', null, at(2026, 3, 29, 9, 30))), [2026, 3, 29, 10, 30]);
});

test('9:00 on the due day in zones far from UTC', () => {
    const script = `
        const { reminderDateFor } = require(${JSON.stringify(path.join(__dirname, '../.test-build/tasks/taskReminders'))});
        const now = new Date(2026, 11, 18, 7, 0).getTime();
        const d = reminderDateFor('2026-12-18', null, now);
        const t = reminderDateFor('2026-12-18', '17:30', now);
        process.stdout.write(JSON.stringify([d.getDate(), d.getHours(), d.getMinutes(), t.getDate(), t.getHours(), t.getMinutes()]));
    `;
    for (const zone of ['Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Kolkata', 'UTC']) {
        const run = spawnSync(process.execPath, ['-e', script], { env: { ...process.env, TZ: zone }, encoding: 'utf8' });
        assert.equal(run.status, 0, run.stderr);
        assert.deepEqual(JSON.parse(run.stdout), [18, 9, 0, 18, 17, 30], zone);
    }
});
