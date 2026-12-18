const test = require('node:test');
const assert = require('node:assert/strict');
const {
    createShareDrain,
    planOrphanedShares,
    sharedAudioMimeType,
    SHARE_DRAIN_MAX_PER_ROUND,
    ORPHANED_SHARE_MAX_AGE_MS,
} = require('../.test-build/shareDrain/shareDrain.js');

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a share that arrives while the previous one is imported is taken afterwards', async () => {
    // The native queue; the event for the second share comes while the first is imported.
    const queue = ['first'];
    const imported = [];
    let release;
    const drain = createShareDrain(async () => {
        const item = queue.shift();
        if (!item) return false;
        if (item === 'first') await new Promise((resolve) => { release = resolve; });
        imported.push(item);
        return true;
    });
    const done = drain.request();
    await tick();
    queue.push('second');
    void drain.request(); // the event: busy, must not be dropped
    release();
    await done;
    assert.deepEqual(imported, ['first', 'second']);
    assert.equal(drain.isRunning(), false);
});

test('an event racing an empty check is not lost (the old "busy" return)', async () => {
    // A check started for another reason sees an empty queue; the share lands
    // and its event arrives before that check has finished.
    const queue = [];
    const imported = [];
    let calls = 0;
    let releaseEmpty;
    const drain = createShareDrain(async () => {
        calls += 1;
        // It looked before the share was there; its answer comes back late.
        if (calls === 1) {
            await new Promise((resolve) => { releaseEmpty = resolve; });
            return false;
        }
        const item = queue.shift();
        if (!item) return false;
        imported.push(item);
        return true;
    });
    const first = drain.request();
    await tick();
    queue.push('shared.wav');
    const second = drain.request();
    releaseEmpty();
    await Promise.all([first, second]);
    assert.deepEqual(imported, ['shared.wav']);
});

test('the queue is drained to the end in one go, and a throwing take ends only that round', async () => {
    const queue = ['a', 'b', 'c'];
    const seen = [];
    const drain = createShareDrain(async () => {
        const item = queue.shift();
        if (!item) return false;
        seen.push(item);
        return true;
    });
    await drain.request();
    assert.deepEqual(seen, ['a', 'b', 'c']);

    let fail = true;
    const after = [];
    const flaky = createShareDrain(async () => {
        if (fail) { fail = false; throw new Error('bridge'); }
        if (after.length) return false;
        after.push('x');
        return true;
    });
    await flaky.request();
    assert.deepEqual(after, []);
    await flaky.request();
    assert.deepEqual(after, ['x']);
});

test('a native side that never empties cannot hang the drain', async () => {
    let calls = 0;
    const drain = createShareDrain(async () => { calls += 1; return true; });
    await drain.request();
    assert.equal(calls, SHARE_DRAIN_MAX_PER_ROUND);
});

test('files an earlier run left: recent ones imported oldest first, old ones removed, journaled ones left alone', () => {
    const now = 10 * ORPHANED_SHARE_MAX_AGE_MS;
    const plan = planOrphanedShares([
        { path: 'file:///cache/shared/shared_2.wav', modifiedMs: now - 60_000 },
        { path: 'file:///cache/shared/shared_1.wav', modifiedMs: now - 120_000 },
        { path: 'file:///cache/shared/old.m4a', modifiedMs: now - ORPHANED_SHARE_MAX_AGE_MS - 1 },
        { path: 'file:///cache/shared/broken.mp3', modifiedMs: 0 },
        { path: 'file:///cache/shared/journaled.wav', modifiedMs: now - 1000 },
    ], new Set(['file:///cache/shared/journaled.wav']), now);
    assert.deepEqual(plan.importPaths, ['file:///cache/shared/shared_1.wav', 'file:///cache/shared/shared_2.wav']);
    assert.deepEqual(plan.removePaths, ['file:///cache/shared/old.m4a', 'file:///cache/shared/broken.mp3']);
});

test('the type of a left-behind copy comes from its extension', () => {
    assert.equal(sharedAudioMimeType('file:///c/shared/shared_1.wav'), 'audio/wav');
    assert.equal(sharedAudioMimeType('file:///c/shared/shared_1.MP3'), 'audio/mpeg');
    assert.equal(sharedAudioMimeType('file:///c/shared/shared_1.ogg'), 'audio/ogg');
    assert.equal(sharedAudioMimeType('file:///c/shared/shared_1'), 'audio/mp4');
});
