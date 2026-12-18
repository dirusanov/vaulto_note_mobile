const test = require('node:test');
const assert = require('node:assert/strict');
const {
    createTranscriptionKeepAlive,
    shouldKeepAliveForUpload,
    normalizePercent,
} = require('../.test-build/keepAlive/transcriptionKeepAlive.js');

const fakeNative = (options = {}) => {
    const log = [];
    const native = {
        start: async (progress) => {
            log.push(['start', progress]);
            if (options.startThrows) throw Error('ForegroundServiceStartNotAllowedException');
            return options.refuse ? false : true;
        },
        update: async (progress) => { log.push(['update', progress]); },
        stop: async () => { log.push(['stop']); },
    };
    return { native, log };
};

test('starts with the first holder, stops after the last', async () => {
    const { native, log } = fakeNative();
    const keepAlive = createTranscriptionKeepAlive(() => native);
    const a = keepAlive.acquire();
    const b = keepAlive.acquire();
    await keepAlive.settled();
    assert.deepEqual(log, [['start', null]]);
    a.release();
    a.release(); // idempotent
    await keepAlive.settled();
    assert.equal(keepAlive.isRunning(), true, 'the second holder still needs it');
    b.release();
    await keepAlive.settled();
    assert.deepEqual(log, [['start', null], ['stop']]);
    assert.equal(keepAlive.holders(), 0);
});

test('progress is whole percent, deduplicated, and stops after release', async () => {
    const { native, log } = fakeNative();
    const keepAlive = createTranscriptionKeepAlive(() => native);
    const hold = keepAlive.acquire();
    await keepAlive.settled();
    for (const p of [0.4, 1, 1.9, 2, 150, Number.NaN]) hold.progress(p);
    await keepAlive.settled();
    hold.release();
    hold.progress(7);
    await keepAlive.settled();
    assert.deepEqual(log, [['start', null], ['update', 0], ['update', 1], ['update', 2], ['update', 100], ['stop']]);
});

test('run releases on success, failure and cancellation', async () => {
    const { native, log } = fakeNative();
    const keepAlive = createTranscriptionKeepAlive(() => native);
    const work = () => new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await keepAlive.run(async (progress) => { await work(); progress(30); return 'text'; }), 'text');
    await keepAlive.settled();
    await assert.rejects(keepAlive.run(async () => { await work(); throw Error('cancelled'); }), /cancelled/);
    await keepAlive.settled();
    assert.deepEqual(log, [['start', null], ['update', 30], ['stop'], ['start', null], ['stop']]);
    assert.equal(keepAlive.isRunning(), false);
});

test('a refused or failing start never fails the transcription and is not stopped', async () => {
    for (const options of [{ refuse: true }, { startThrows: true }]) {
        const { native, log } = fakeNative(options);
        const keepAlive = createTranscriptionKeepAlive(() => native);
        assert.equal(await keepAlive.run(async (progress) => { await keepAlive.settled(); progress(10); return 1; }), 1);
        await keepAlive.settled();
        assert.deepEqual(log, [['start', null]]);
    }
});

test('no native module (iOS, old build): a no-op', async () => {
    const keepAlive = createTranscriptionKeepAlive(() => null);
    assert.equal(await keepAlive.run(async (progress) => { progress(50); return 'ok'; }), 'ok');
    await keepAlive.settled();
    assert.equal(keepAlive.isRunning(), false);
});

test('released before the start ran: nothing starts; re-acquired before the stop ran: nothing stops', async () => {
    const { native, log } = fakeNative();
    const keepAlive = createTranscriptionKeepAlive(() => native);
    keepAlive.acquire().release();
    await keepAlive.settled();
    assert.deepEqual(log, []);

    const first = keepAlive.acquire();
    await keepAlive.settled();
    first.release();
    const second = keepAlive.acquire(); // next queued recording
    await keepAlive.settled();
    assert.deepEqual(log, [['start', null]]);
    assert.equal(keepAlive.isRunning(), true);
    second.release();
    await keepAlive.settled();
    assert.deepEqual(log, [['start', null], ['stop']]);
});

test('only long uploads are held', () => {
    assert.equal(shouldKeepAliveForUpload(200_000), false);
    assert.equal(shouldKeepAliveForUpload(1_000_000), true);
    assert.equal(shouldKeepAliveForUpload(8_000_000), true);
    assert.equal(shouldKeepAliveForUpload(undefined), false);
    assert.equal(shouldKeepAliveForUpload(Number.NaN), false);
    assert.equal(normalizePercent(-3), 0);
});
