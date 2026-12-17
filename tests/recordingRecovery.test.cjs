const test = require('node:test');
const assert = require('node:assert/strict');
const {
    RAW_AUDIO_MAX_AGE_MS,
    RECOVERY_MAX_AGE_MS,
    RECOVERY_SETTLE_MS,
    emptyRecoveryState,
    fileNameOf,
    findRecoveryGroups,
    parseRecoveryState,
    playableParts,
    pruneRecoveryState,
    shouldSweepRecorderOutput,
    withHandled,
    withSessionFile,
} = require('../.test-build/recorderAudio/recordingRecovery.js');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = 1_800_000_000_000;

const meetingSession = { id: 'm1', startedAt: NOW - HOUR, mode: 'meeting' };

const meetingState = () => {
    let state = emptyRecoveryState();
    for (const name of ['recording-a.m4a', 'recording-b.m4a', 'recording-c.m4a']) {
        state = withSessionFile(state, meetingSession, name);
    }
    return state;
};

test('file name from a file:// uri', () => {
    assert.equal(fileNameOf('file:///data/user/0/app/cache/Audio/recording-1.m4a'), 'recording-1.m4a');
    assert.equal(fileNameOf('recording-2.m4a'), 'recording-2.m4a');
});

test('a killed meeting comes back as one group, parts in recording order', () => {
    const files = [
        { name: 'recording-c.m4a', modifiedMs: NOW - 40 * MIN },
        { name: 'recording-a.m4a', modifiedMs: NOW - 55 * MIN },
        { name: 'recording-b.m4a', modifiedMs: NOW - 50 * MIN },
    ];
    const groups = findRecoveryGroups(files, meetingState(), NOW);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].files, ['recording-a.m4a', 'recording-b.m4a', 'recording-c.m4a']);
    assert.equal(groups[0].meeting, true);
    assert.equal(groups[0].startedAt, meetingSession.startedAt);
});

test('files a note already holds are not offered', () => {
    const state = withHandled(meetingState(), ['recording-a.m4a', 'recording-b.m4a', 'recording-c.m4a'], NOW - 30 * MIN);
    assert.equal(state.sessions.length, 0, 'a fully stored session is forgotten');
    const files = [{ name: 'recording-a.m4a', modifiedMs: NOW - 55 * MIN }];
    assert.deepEqual(findRecoveryGroups(files, state, NOW), []);
});

test('files of unknown recordings (older versions) are offered one by one', () => {
    const files = [
        { name: 'recording-x.m4a', modifiedMs: NOW - 3 * HOUR },
        { name: 'recording-y.m4a', modifiedMs: NOW - 2 * HOUR },
        { name: 'notes.txt', modifiedMs: NOW - 2 * HOUR },
    ];
    const groups = findRecoveryGroups(files, emptyRecoveryState(), NOW);
    assert.deepEqual(groups.map((g) => g.files), [['recording-x.m4a'], ['recording-y.m4a']]);
    assert.ok(groups.every((g) => !g.meeting));
});

test('a file still being written, or one of this run, is not offered', () => {
    const files = [
        { name: 'recording-new.m4a', modifiedMs: NOW - RECOVERY_SETTLE_MS + 1000 },
        { name: 'recording-mine.m4a', modifiedMs: NOW - HOUR },
    ];
    assert.deepEqual(findRecoveryGroups(files, emptyRecoveryState(), NOW, new Set(['recording-mine.m4a'])), []);
});

test('a session with a part recorded in this run is the current one', () => {
    const files = [
        { name: 'recording-a.m4a', modifiedMs: NOW - 55 * MIN },
        { name: 'recording-b.m4a', modifiedMs: NOW - 50 * MIN },
    ];
    assert.deepEqual(findRecoveryGroups(files, meetingState(), NOW, new Set(['recording-c.m4a'])), []);
});

test('leftovers older than the weekly limit are no longer offered', () => {
    const files = [{ name: 'recording-old.m4a', modifiedMs: NOW - RECOVERY_MAX_AGE_MS - MIN }];
    assert.deepEqual(findRecoveryGroups(files, emptyRecoveryState(), NOW), []);
});

test('sweep keeps undecided recordings up to a week, decided ones a day', () => {
    const twoDaysOld = { name: 'recording-a.m4a', modifiedMs: NOW - 2 * DAY };
    assert.equal(shouldSweepRecorderOutput(twoDaysOld, false, NOW), false, 'the user has not seen it yet');
    assert.equal(shouldSweepRecorderOutput(twoDaysOld, true, NOW), true, 'already in a note');
    const weekOld = { name: 'recording-b.m4a', modifiedMs: NOW - RECOVERY_MAX_AGE_MS - MIN };
    assert.equal(shouldSweepRecorderOutput(weekOld, false, NOW), true);
    const fresh = { name: 'recording-c.m4a', modifiedMs: NOW - RAW_AUDIO_MAX_AGE_MS + MIN };
    assert.equal(shouldSweepRecorderOutput(fresh, true, NOW), false);
    assert.equal(shouldSweepRecorderOutput({ name: 'x.m4a', modifiedMs: 0 }, true, NOW), false, 'unknown age: kept');
});

test('only parts that play are saved; their lengths add up', () => {
    const result = playableParts(['a', 'b', 'c'], [270_000, 270_400, null]);
    assert.deepEqual(result.playable, ['a', 'b']);
    assert.deepEqual(result.broken, ['c']);
    assert.equal(result.seconds, 540);
    assert.deepEqual(playableParts(['only'], [0]).playable, []);
});

test('pruning forgets files that are gone and stale sessions', () => {
    let state = withHandled(meetingState(), ['recording-a.m4a'], NOW);
    state = withSessionFile(state, { id: 'old', startedAt: NOW - 30 * DAY, mode: 'note' }, 'recording-old.m4a');
    const pruned = pruneRecoveryState(state, new Set(['recording-b.m4a', 'recording-old.m4a']), NOW);
    assert.deepEqual(pruned.handled, {});
    assert.deepEqual(pruned.sessions.map((s) => [s.id, s.files]), [['m1', ['recording-b.m4a']]]);
});

test('stored state survives a round trip and junk is tolerated', () => {
    const state = withHandled(meetingState(), ['recording-a.m4a'], NOW);
    assert.deepEqual(parseRecoveryState(JSON.stringify(state)), state);
    assert.deepEqual(parseRecoveryState('{oops'), emptyRecoveryState());
    assert.deepEqual(parseRecoveryState(null), emptyRecoveryState());
    assert.deepEqual(parseRecoveryState('{"sessions":[{"id":1}],"handled":{"a":"x"}}'), emptyRecoveryState());
});

test('a part added twice is kept once', () => {
    let state = withSessionFile(emptyRecoveryState(), meetingSession, 'recording-a.m4a');
    state = withSessionFile(state, meetingSession, 'recording-a.m4a');
    assert.deepEqual(state.sessions[0].files, ['recording-a.m4a']);
});
