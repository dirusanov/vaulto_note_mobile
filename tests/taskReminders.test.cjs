const test = require('node:test');
const assert = require('node:assert/strict');
const { reconcileTaskReminders, taskChecklistStates } = require('../.test-build/tasks/taskReminders');

const NOW = new Date(2026, 11, 1, 12, 0).getTime();
const future = new Date(NOW + 24 * 3600_000).toISOString();
const entry = (over = {}) => ({ id: 'n1', userId: 'u1', noteId: 'note1', title: 'Send the estimate to Mark', at: future, ...over });
const readable = (...texts) => () => ({ kind: 'readable', texts });

test('checklist lines that are the task, with their state', () => {
    const md = '# Call\n- [ ] Send the estimate to Mark — Fri, Dec 4\n- [x] Buy milk\ntext';
    assert.deepEqual(taskChecklistStates('Send the estimate to Mark', md), [false]);
    assert.deepEqual(taskChecklistStates('Buy milk', md), [true]);
    assert.deepEqual(taskChecklistStates('Call Anna', md), []);
});

test('deleting the note cancels its reminder', () => {
    const result = reconcileTaskReminders([entry()], 'u1', () => ({ kind: 'deleted' }), NOW);
    assert.deepEqual(result.cancel, ['n1']);
    assert.deepEqual(result.entries, []);
});

test('ticking the task cancels the reminder, an open task keeps it', () => {
    const open = reconcileTaskReminders([entry()], 'u1', readable('- [ ] Send the estimate to Mark'), NOW);
    assert.deepEqual(open.cancel, []);
    assert.equal(open.entries[0].seenInNote, true);
    const done = reconcileTaskReminders(open.entries, 'u1', readable('- [x] Send the estimate to Mark'), NOW);
    assert.deepEqual(done.cancel, ['n1']);
});

test('the task taken out of the checklist cancels the reminder only once it was there', () => {
    const neverAdded = reconcileTaskReminders([entry()], 'u1', readable('Promised to send the estimate by Friday'), NOW);
    assert.deepEqual(neverAdded.cancel, []);
    assert.equal(neverAdded.changed, false);
    const removed = reconcileTaskReminders([entry({ seenInNote: true })], 'u1', readable('- [ ] Buy milk'), NOW);
    assert.deepEqual(removed.cancel, ['n1']);
});

test('an open copy in another version keeps the reminder', () => {
    const result = reconcileTaskReminders([entry()], 'u1', readable('- [x] Send the estimate to Mark', '- [ ] Send the estimate to Mark'), NOW);
    assert.deepEqual(result.cancel, []);
});

test('unreadable notes, other accounts and fired reminders', () => {
    const locked = reconcileTaskReminders([entry({ seenInNote: true })], 'u1', () => ({ kind: 'unknown' }), NOW);
    assert.deepEqual(locked.cancel, []);
    const other = reconcileTaskReminders([entry({ userId: 'u2' })], 'u1', () => ({ kind: 'deleted' }), NOW);
    assert.deepEqual(other.cancel, []);
    assert.equal(other.entries.length, 1);
    const fired = reconcileTaskReminders([entry({ at: new Date(NOW - 3600_000).toISOString() })], 'u1', () => ({ kind: 'deleted' }), NOW);
    assert.deepEqual(fired.cancel, []);
    assert.deepEqual(fired.entries, []);
    assert.equal(fired.changed, true);
});
