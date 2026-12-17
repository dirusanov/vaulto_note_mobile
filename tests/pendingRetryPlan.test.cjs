const test = require('node:test');
const assert = require('node:assert/strict');
const {
    isBackgroundRetryable,
    selectBackgroundRetryJobs,
    nextBackoff,
    clearOfflineBackoff,
    nextWakeDelay,
    classifyAttempt,
    createSingleFlight,
    createRecordingLocks,
    BACKGROUND_RETRY_DELAYS_MS,
} = require('../.test-build/pendingRetry/pendingRetryPlan.js');

const job = (patch = {}) => ({ noteId: 'n1', recordingId: 'r1', variantId: 'original', ...patch });
const state = (patch = {}) => ({
    now: 1000,
    backoff: new Map(),
    busyRecordingIds: new Set(),
    openNoteIds: new Set(),
    ...patch,
});

test('only recordings that waited for the network (or were never tried) go on their own', () => {
    assert.equal(isBackgroundRetryable(job()), true);
    assert.equal(isBackgroundRetryable(job({ failure: 'offline' })), true);
    assert.equal(isBackgroundRetryable(job({ failure: 'network' })), true);
    // Used-up minutes, a missing model and a server error wait for the person.
    assert.equal(isBackgroundRetryable(job({ failure: 'limit' })), false);
    assert.equal(isBackgroundRetryable(job({ failure: 'model' })), false);
    assert.equal(isBackgroundRetryable(job({ failure: 'error' })), false);
});

test('meetings and recordings meant for another version are left to the note', () => {
    assert.equal(isBackgroundRetryable(job({ segments: ['a', 'b'] })), false);
    assert.equal(isBackgroundRetryable(job({ segments: [] })), true);
    assert.equal(isBackgroundRetryable(job({ variantId: 'imp-1' })), false);
});

test('selection skips busy recordings, open notes, paused and skipped ones, keeps queue order', () => {
    const jobs = [
        job({ recordingId: 'a' }),
        job({ recordingId: 'b', failure: 'limit' }),
        job({ recordingId: 'c' }),
        job({ recordingId: 'd', noteId: 'open' }),
        job({ recordingId: 'e' }),
        job({ recordingId: 'f' }),
        job({ recordingId: 'g' }),
        job({ recordingId: 'a', noteId: 'n2' }),
    ];
    const picked = selectBackgroundRetryJobs(jobs, state({
        busyRecordingIds: new Set(['c']),
        openNoteIds: new Set(['open']),
        backoff: new Map([['e', { attempts: 1, nextAt: 5000 }], ['f', { attempts: 1, nextAt: 1000 }]]),
        skippedRecordingIds: new Set(['g']),
    }));
    assert.deepEqual(picked.map((item) => item.recordingId), ['a', 'f']);
});

test('backoff grows and stops growing at the last step', () => {
    let entry;
    const seen = [];
    for (let i = 0; i < BACKGROUND_RETRY_DELAYS_MS.length + 2; i++) {
        entry = nextBackoff(entry, 0);
        seen.push(entry.nextAt);
    }
    assert.deepEqual(seen.slice(0, BACKGROUND_RETRY_DELAYS_MS.length), BACKGROUND_RETRY_DELAYS_MS);
    const last = BACKGROUND_RETRY_DELAYS_MS[BACKGROUND_RETRY_DELAYS_MS.length - 1];
    assert.equal(seen[seen.length - 1], last);
    assert.equal(entry.attempts, BACKGROUND_RETRY_DELAYS_MS.length + 2);
    for (let i = 1; i < BACKGROUND_RETRY_DELAYS_MS.length; i++) {
        assert.ok(BACKGROUND_RETRY_DELAYS_MS[i] > BACKGROUND_RETRY_DELAYS_MS[i - 1]);
    }
});

test('the network coming back lifts the pause of recordings that only waited for it', () => {
    const backoff = new Map([
        ['off', { attempts: 3, nextAt: 99999 }],
        ['net', { attempts: 3, nextAt: 99999 }],
        ['new', { attempts: 1, nextAt: 99999 }],
    ]);
    clearOfflineBackoff(backoff, [
        job({ recordingId: 'off', failure: 'offline' }),
        job({ recordingId: 'net', failure: 'network' }),
        job({ recordingId: 'new' }),
    ]);
    assert.deepEqual([...backoff.keys()], ['net']);
});

test('the next wake is the earliest pause of a recording that may still go', () => {
    const backoff = new Map([
        ['a', { attempts: 1, nextAt: 31000 }],
        ['b', { attempts: 2, nextAt: 121000 }],
        ['c', { attempts: 1, nextAt: 2000 }],
    ]);
    assert.equal(nextWakeDelay([job({ recordingId: 'a' }), job({ recordingId: 'b' })], backoff, 1000), 30000);
    // A recording that will not go on its own wakes nothing.
    assert.equal(nextWakeDelay([job({ recordingId: 'c', failure: 'limit' })], backoff, 1000), null);
    assert.equal(nextWakeDelay([job({ recordingId: 'zz' })], backoff, 1000), null);
});

test('an attempt: done, later (network), or left for the person', () => {
    const base = { success: false, networkError: false, offline: false, limitOrAuth: false };
    assert.deepEqual(classifyAttempt({ ...base, success: true }), { kind: 'done' });
    assert.deepEqual(classifyAttempt({ ...base, cloudConsentMissing: true }), { kind: 'noConsent' });
    assert.deepEqual(classifyAttempt({ ...base, limitOrAuth: true }), { kind: 'failed', failure: 'limit', stopPass: true });
    assert.deepEqual(classifyAttempt({ ...base, networkError: true, offline: true }), { kind: 'later', failure: 'offline', stopPass: true });
    assert.deepEqual(classifyAttempt({ ...base, networkError: true }), { kind: 'later', failure: 'network', stopPass: true });
    // A server error on one recording does not stop the others.
    assert.deepEqual(classifyAttempt(base), { kind: 'failed', failure: 'error', stopPass: false });
});

test('single flight: calls during a run make exactly one more run, never two at once', async () => {
    let active = 0;
    let maxActive = 0;
    let runs = 0;
    let release;
    const flight = createSingleFlight(async () => {
        runs++;
        active++;
        maxActive = Math.max(maxActive, active);
        if (runs === 1) await new Promise((resolve) => { release = resolve; });
        active--;
    });
    const first = flight.run();
    assert.equal(flight.isRunning(), true);
    const second = flight.run();
    const third = flight.run();
    release();
    await Promise.all([first, second, third]);
    assert.equal(runs, 2);
    assert.equal(maxActive, 1);
    assert.equal(flight.isRunning(), false);
    await flight.run();
    assert.equal(runs, 3);
});

test('single flight survives a failing run', async () => {
    let runs = 0;
    const flight = createSingleFlight(async () => {
        runs++;
        throw new Error('boom');
    });
    await flight.run();
    await flight.run();
    assert.equal(runs, 2);
});

test('a recording has one holder at a time', () => {
    const locks = createRecordingLocks();
    const release = locks.tryLock('r1');
    assert.equal(typeof release, 'function');
    assert.equal(locks.tryLock('r1'), null);
    assert.equal(locks.isLocked('r1'), true);
    assert.ok(locks.tryLock('r2'));
    release();
    release(); // twice is harmless and does not free someone else's claim
    const again = locks.tryLock('r1');
    assert.ok(again);
    release();
    assert.equal(locks.isLocked('r1'), true);
    again();
    assert.equal(locks.isLocked('r1'), false);
});
