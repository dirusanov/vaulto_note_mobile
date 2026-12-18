const test = require('node:test');
const assert = require('node:assert/strict');
const {
    choicesAfterCloudRefusal,
    isCloudRefusal,
    refusalNotice,
    declinedRetryRoute,
} = require('../.test-build/consentRefusal/utils/cloudRefusal.js');
const {
    recordingStatusOf,
    noteRecordingStatuses,
    recordingFailureFor,
    isRecordingFailure,
} = require('../.test-build/consentRefusal/utils/recordingStatus.js');
const { isBackgroundRetryable, selectBackgroundRetryJobs } = require('../.test-build/consentRefusal/utils/pendingRetryPlan.js');

const ctx = (patch = {}) => ({ onDeviceSupported: true, modelDownloaded: false, modelBytes: 190085487, offline: false, ...patch });

test('a refused cloud is a choice: the phone, the cloud after all, or audio only', () => {
    // The speech model is there: transcribe on the phone at once.
    assert.deepEqual(choicesAfterCloudRefusal(ctx({ modelDownloaded: true })), ['audioOnly', 'allowCloud', 'onDevice']);
    // No model yet: offered as a download (its size is shown), then transcribed.
    assert.deepEqual(choicesAfterCloudRefusal(ctx()), ['audioOnly', 'allowCloud', 'downloadModel']);
});

test('the phone is the main choice (last button), audio only the quiet one (first)', () => {
    const choices = choicesAfterCloudRefusal(ctx());
    assert.equal(choices[0], 'audioOnly');
    assert.equal(choices[choices.length - 1], 'downloadModel');
});

test('no download is offered when it cannot happen; audio only and the cloud always stay', () => {
    // Offline: a download cannot start.
    assert.deepEqual(choicesAfterCloudRefusal(ctx({ offline: true })), ['audioOnly', 'allowCloud']);
    // No room for the model, or its size is unknown.
    assert.deepEqual(choicesAfterCloudRefusal(ctx({ modelBytes: null })), ['audioOnly', 'allowCloud']);
    assert.deepEqual(choicesAfterCloudRefusal(ctx({ modelBytes: 0 })), ['audioOnly', 'allowCloud']);
    // A build without on-device speech (web, the module missing).
    assert.deepEqual(choicesAfterCloudRefusal(ctx({ onDeviceSupported: false, modelDownloaded: true })), ['audioOnly', 'allowCloud']);
    // A downloaded model works offline too.
    assert.deepEqual(choicesAfterCloudRefusal(ctx({ offline: true, modelDownloaded: true })), ['audioOnly', 'allowCloud', 'onDevice']);
});

test('only a refused cloud permission counts as a refusal, never a real failure', () => {
    assert.equal(isCloudRefusal({ success: false, errorKind: 'cloudConsent', error: 'Cloud AI permission required.' }), true);
    assert.equal(isCloudRefusal({ success: false, errorKind: 'network' }), false);
    assert.equal(isCloudRefusal({ success: false, error: 'Usage limit reached' }), false);
    assert.equal(isCloudRefusal({ success: true, text: 'hi', errorKind: 'cloudConsent' }), false);
});

test('the choices follow the first "no"; a second one gets a short note; silent retries say nothing', () => {
    assert.equal(refusalNotice({ silent: false, firstAsk: true }), 'choices');
    assert.equal(refusalNotice({ silent: false, firstAsk: false }), 'toast');
    assert.equal(refusalNotice({ silent: true, firstAsk: true }), 'none');
    assert.equal(refusalNotice({ silent: true, firstAsk: false }), 'none');
});

test('a refusal is remembered as "declined", whatever else the attempt looked like', () => {
    const base = { offline: false, networkError: false, limitOrAuth: false, modelRequired: false };
    assert.equal(recordingFailureFor({ ...base, cloudRefused: true }), 'declined');
    assert.equal(recordingFailureFor({ ...base, cloudRefused: true, offline: true, networkError: true }), 'declined');
    // Without it nothing changes: a real error stays an error.
    assert.equal(recordingFailureFor(base), 'error');
    assert.equal(isRecordingFailure('declined'), true);
});

test('a declined recording stays in the queue as "audio only", not failed and not waiting for the network', () => {
    const env = { activeRecordingIds: new Set(), offline: false, canTranscribeOnDevice: false };
    const item = { noteId: 'n1', recordingId: 'r1', failure: 'declined' };
    assert.equal(recordingStatusOf(item, env), 'audioOnly');
    assert.equal(recordingStatusOf(item, { ...env, offline: true }), 'audioOnly');
    // Being transcribed (on the phone, or the cloud allowed after all) says so.
    assert.equal(recordingStatusOf(item, { ...env, activeRecordingIds: new Set(['r1']) }), 'transcribing');
    // A real failure in the same note is what the card shows first.
    const statuses = noteRecordingStatuses({
        ...env,
        pending: [item, { noteId: 'n1', recordingId: 'r2', failure: 'error' }, { noteId: 'n2', recordingId: 'r3', failure: 'declined' }, { noteId: 'n2', recordingId: 'r4' }],
    });
    assert.equal(statuses.get('n1'), 'failed');
    assert.equal(statuses.get('n2'), 'audioOnly');
});

test('a declined recording never goes to the cloud on its own', () => {
    // The background retry leaves it alone altogether.
    const job = { noteId: 'n1', recordingId: 'r1', variantId: 'original', failure: 'declined' };
    assert.equal(isBackgroundRetryable(job), false);
    assert.deepEqual(selectBackgroundRetryJobs([job], { now: 0, backoff: new Map(), busyRecordingIds: new Set(), openNoteIds: new Set() }), []);
    // The note retries it only on the phone, and only with the model ready.
    assert.equal(declinedRetryRoute({ localSpeechReady: true }), 'device');
    assert.equal(declinedRetryRoute({ localSpeechReady: false }), null);
});

test('a download picked from the refusal dialog starts at once; elsewhere it is asked first', () => {
    const { modelDownloadStart } = require('../.test-build/consentRefusal/utils/cloudRefusal.js');
    // The button already said "download 190 MB": no second "Speech without internet?" dialog.
    assert.equal(modelDownloadStart('refusalChoice'), 'start');
    // Where the dialog is the first mention of the size, it still asks.
    assert.equal(modelDownloadStart('pendingBanner'), 'confirm');
    assert.equal(modelDownloadStart('modelRequired'), 'confirm');
    assert.equal(modelDownloadStart('offer'), 'confirm');
});

test('once the model is downloaded and on, the refused recording goes to the phone without asking', () => {
    // The modal turns local models on after the download: the queue retry then takes the declined job.
    assert.equal(declinedRetryRoute({ localSpeechReady: true }), 'device');
    assert.equal(declinedRetryRoute({ localSpeechReady: false }), null);
});
