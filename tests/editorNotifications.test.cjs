const test = require('node:test');
const assert = require('node:assert/strict');

const { editorTransientResultSurface } = require('../.test-build/editor/utils/editorNotifications');

const allPending = {
    undoMessage: 'Version deleted',
    slowDeviceHint: true,
    toastMessage: 'Copied',
    inlineNoticeMessage: 'Request needs attention',
    blockingModalVisible: false,
};

test('Undo keeps first priority, followed by the slow-device hint', () => {
    assert.equal(editorTransientResultSurface(allPending), 'undo');
    assert.equal(editorTransientResultSurface({ ...allPending, undoMessage: null }), 'slowDeviceHint');
});

test('a toast owns the shared InlineNotice slot ahead of the agent notice', () => {
    assert.equal(editorTransientResultSurface({
        ...allPending,
        undoMessage: null,
        slowDeviceHint: false,
    }), 'toast');
    assert.equal(editorTransientResultSurface({
        ...allPending,
        undoMessage: null,
        slowDeviceHint: false,
        toastMessage: null,
    }), 'inlineNotice');
});

test('no pending message leaves the transient slot empty', () => {
    assert.equal(editorTransientResultSurface({
        undoMessage: null,
        slowDeviceHint: false,
        toastMessage: null,
        inlineNoticeMessage: null,
        blockingModalVisible: false,
    }), null);
});

test('a blocking modal suppresses every transient result without dropping its state', () => {
    assert.equal(editorTransientResultSurface({
        ...allPending,
        blockingModalVisible: true,
    }), null);
});
