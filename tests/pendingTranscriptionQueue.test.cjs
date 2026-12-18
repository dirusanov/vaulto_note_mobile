const test = require('node:test');
const assert = require('node:assert/strict');
const {
    pickNextJob,
    nextWakeDelay,
    createBackoff,
    createNoteClaims,
    backoffDelay,
    BACKOFF_STEPS_MS,
    jobKey,
    isNoteOpenToWorker,
    backgroundTextAction,
} = require('../.test-build/keepAlive/pendingTranscriptionQueue.js');

const job = (noteId, recordingId, extra = {}) => ({ noteId, recordingId, variantId: 'original', ...extra });
const notes = (map) => (id) => map[id];
const context = (overrides = {}) => ({
    now: 1_000_000,
    getNote: notes({ a: {}, b: {}, c: {} }),
    isNoteBusy: () => false,
    backoff: createBackoff(),
    ...overrides,
});

test('picks the first job in queue order', () => {
    const jobs = [job('a', '1'), job('b', '2')];
    assert.equal(pickNextJob(jobs, context()), jobs[0]);
    assert.equal(pickNextJob([], context()), null);
});

test('leaves out notes the worker may not touch', () => {
    const jobs = [job('gone', '0'), job('del', '1'), job('lock', '2'), job('hid', '3'), job('out', '4'), job('arch', '5'), job('ok', '6')];
    const getNote = notes({
        del: { deleted: true },
        lock: { locked: true },
        hid: { privacy: 'hidden' },
        out: { pending_delete: true },
        arch: { reset_archived: true },
        ok: { privacy: 'normal' },
    });
    assert.equal(pickNextJob(jobs, context({ getNote })).noteId, 'ok');
    assert.equal(isNoteOpenToWorker(undefined), false, 'another account\'s note is not in this store');
});

test('skips notes held by a screen or the worker, and jobs waiting for the agent', () => {
    const jobs = [job('a', '1', { awaitingAgent: true }), job('b', '2'), job('c', '3')];
    assert.equal(pickNextJob(jobs, context({ isNoteBusy: (id) => id === 'b' })).noteId, 'c');
    assert.equal(pickNextJob(jobs, context({ isNoteBusy: () => true })), null);
});

test('a failed job waits, longer each time; others go first', () => {
    const backoff = createBackoff();
    const jobs = [job('a', '1'), job('b', '2')];
    const now = 1_000_000;
    backoff.fail(jobKey(jobs[0]), now);
    assert.equal(pickNextJob(jobs, context({ backoff, now })).noteId, 'b');
    assert.equal(pickNextJob([jobs[0]], context({ backoff, now: now + BACKOFF_STEPS_MS[0] - 1 })), null);
    assert.equal(pickNextJob([jobs[0]], context({ backoff, now: now + BACKOFF_STEPS_MS[0] })), jobs[0]);

    const second = backoff.fail(jobKey(jobs[0]), now);
    assert.equal(second.failures, 2);
    assert.equal(second.until, now + BACKOFF_STEPS_MS[1]);
    backoff.succeed(jobKey(jobs[0]));
    assert.equal(pickNextJob([jobs[0]], context({ backoff, now })), jobs[0], 'success clears the wait');
});

test('backoff grows and stops at the last step', () => {
    assert.equal(backoffDelay(0), 0);
    assert.equal(backoffDelay(1), BACKOFF_STEPS_MS[0]);
    assert.ok(backoffDelay(2) > backoffDelay(1));
    assert.equal(backoffDelay(99), BACKOFF_STEPS_MS[BACKOFF_STEPS_MS.length - 1]);
});

test('an interrupted job is retried at once, its failure count kept', () => {
    const backoff = createBackoff();
    const now = 5_000;
    backoff.fail(jobKey(job('a', '1')), now);
    backoff.fail(jobKey(job('b', '2')), now);
    backoff.expire((key) => JSON.parse(key)[0] === 'a');
    assert.equal(backoff.isReady(jobKey(job('a', '1')), now), true);
    assert.equal(backoff.isReady(jobKey(job('b', '2')), now), false);
    assert.equal(backoff.fail(jobKey(job('a', '1')), now).failures, 2);
});

test('wakes when the earliest waiting job is ready', () => {
    const backoff = createBackoff();
    const now = 10_000;
    const jobs = [job('a', '1'), job('b', '2'), job('gone', '3')];
    assert.equal(nextWakeDelay(jobs, { now, getNote: notes({ a: {}, b: {} }), backoff }), null);
    backoff.fail(jobKey(jobs[0]), now);
    backoff.fail(jobKey(jobs[1]), now);
    backoff.fail(jobKey(jobs[1]), now);
    backoff.fail(jobKey(jobs[2]), now - 59_000);
    assert.equal(nextWakeDelay(jobs, { now, getNote: notes({ a: {}, b: {} }), backoff }), BACKOFF_STEPS_MS[0]);
});

test('a note is worked on by its screen or by the worker, never both', () => {
    const claims = createNoteClaims();
    const released = [];
    claims.onWorkerReleased((id) => released.push(['worker', id]));
    claims.onScreenReleased((id) => released.push(['screen', id]));

    const screenA = claims.claimForScreen('n');
    const flowA = claims.claimForScreen('n');
    assert.equal(claims.tryClaimForWorker('n'), null, 'open on screen');
    screenA();
    screenA();
    assert.equal(claims.tryClaimForWorker('n'), null, 'a recording flow outlives the screen');
    flowA();
    assert.deepEqual(released, [['screen', 'n']], 'released once, by the last holder');

    const worker = claims.tryClaimForWorker('n');
    assert.ok(worker);
    assert.equal(claims.isWorkerOn('n'), true);
    assert.equal(claims.tryClaimForWorker('n'), null, 'one worker run per note');
    assert.equal(claims.isBusy('n'), true);
    assert.equal(claims.isBusy('other'), false);
    // A screen opened meanwhile is noted; the worker drops its result.
    const screenB = claims.claimForScreen('n');
    assert.equal(claims.isOnScreen('n'), true);
    worker();
    worker();
    assert.deepEqual(released.at(-1), ['worker', 'n']);
    assert.equal(released.filter(([who]) => who === 'worker').length, 1);
    screenB();
});

test('possible voice commands wait for the note screen; dictation goes in', () => {
    assert.equal(backgroundTextAction({ micMode: 'agent' }, { agentAvailable: true, looksLikeCommand: true }), 'defer');
    assert.equal(backgroundTextAction({ micMode: 'agent' }, { agentAvailable: true, looksLikeCommand: false }), 'insert');
    assert.equal(backgroundTextAction({ micMode: 'agent' }, { agentAvailable: false, looksLikeCommand: true }), 'insert');
    assert.equal(backgroundTextAction({ micMode: 'force_text' }, { agentAvailable: true, looksLikeCommand: true }), 'insert');
    assert.equal(backgroundTextAction({ segments: ['x'] }, { agentAvailable: true, looksLikeCommand: true }), 'insert', 'meetings');
    assert.equal(backgroundTextAction({}, { agentAvailable: true, looksLikeCommand: true }), 'defer', 'older jobs default to agent');
});
