const test = require('node:test');
const assert = require('node:assert/strict');
const { getHomeStatusPresentation } = require('../.test-build/homeStatus/homeStatus.js');

const clearState = {
    signedIn: false,
    isOffline: false,
    syncLocked: false,
    resetRecoveryPending: false,
    lockedCount: 0,
};

const ids = (state) => getHomeStatusPresentation(state).statuses.map((status) => status.id);

test('a clear home has no status row', () => {
    assert.deepEqual(getHomeStatusPresentation(clearState), {
        statuses: [],
        primary: null,
        additionalCount: 0,
    });
});

test('offline is derived for guests and signed-in accounts without inventing an action', () => {
    for (const signedIn of [false, true]) {
        const presentation = getHomeStatusPresentation({ ...clearState, signedIn, isOffline: true });
        assert.deepEqual(ids({ ...clearState, signedIn, isOffline: true }), ['offline']);
        assert.equal(presentation.primary.id, 'offline');
        assert.equal(presentation.primary.signedIn, signedIn);
        assert.equal(presentation.primary.action, undefined);
    }
});

test('account encryption states are shown only in their applicable auth state', () => {
    assert.deepEqual(ids({ ...clearState, signedIn: true, syncLocked: true, resetRecoveryPending: true }), [
        'reset-recovery',
        'sync-locked',
    ]);
    assert.deepEqual(ids({ ...clearState, syncLocked: true, resetRecoveryPending: true, lockedCount: 4 }), [
        'signed-out-locked',
    ]);
    assert.equal(getHomeStatusPresentation({ ...clearState, lockedCount: 4 }).primary.lockedCount, 4);
});

test('the highest-priority status is primary and all other current statuses stay available', () => {
    const presentation = getHomeStatusPresentation({
        signedIn: true,
        isOffline: true,
        syncLocked: true,
        resetRecoveryPending: true,
        lockedCount: 0,
    });
    assert.equal(presentation.primary.id, 'reset-recovery');
    assert.deepEqual(presentation.statuses.map((status) => status.id), [
        'reset-recovery',
        'sync-locked',
        'offline',
    ]);
    assert.equal(presentation.additionalCount, 2);
});

test('offline yields to retained locked notes when signed out', () => {
    const presentation = getHomeStatusPresentation({ ...clearState, isOffline: true, lockedCount: 2 });
    assert.equal(presentation.primary.id, 'signed-out-locked');
    assert.equal(presentation.additionalCount, 1);
});

test('reset access is never the compact primary action', () => {
    const presentation = getHomeStatusPresentation({ ...clearState, signedIn: true, syncLocked: true });
    assert.equal(presentation.primary.action, 'unlock');
    assert.equal(presentation.primary.allowsResetAccess, true);
    for (const status of presentation.statuses) {
        assert.notEqual(status.action, 'reset-access');
    }
});
