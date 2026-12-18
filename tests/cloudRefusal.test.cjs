const test = require('node:test');
const assert = require('node:assert/strict');
const {
    choicesAfterCloudRefusal,
    isCloudRefusal,
    refusalNotice,
    declinedRetryRoute,
    consentWaitRetryRoute,
} = require('../.test-build/consentRefusal/utils/cloudRefusal.js');
const {
    recordingStatusOf,
    noteRecordingStatuses,
    recordingFailureFor,
    isRecordingFailure,
} = require('../.test-build/consentRefusal/utils/recordingStatus.js');
const {
    isBackgroundRetryable,
    selectBackgroundRetryJobs,
    nextPassDelay,
    backgroundRouteWithConsent,
    consentWaitEnded,
    classifyAttempt,
} = require('../.test-build/consentRefusal/utils/pendingRetryPlan.js');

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

// A queued recording with no cloud AI permission given (nobody was asked: the
// background and silent retries never ask). Not the person's "no".

test('without a stored permission and without a model, the background asks the server nothing', () => {
    // The route would be the cloud: no permission on the phone means no GET /ai/provider, no upload.
    assert.equal(backgroundRouteWithConsent({ route: 'cloud', cloudConsent: false, localSpeechReady: false }), 'needsConsent');
    // With the permission stored it goes as before (the request still checks the exact provider).
    assert.equal(backgroundRouteWithConsent({ route: 'cloud', cloudConsent: true, localSpeechReady: false }), 'cloud');
    // No permission but the model is ready: the phone takes it, as the note falls back to it.
    assert.equal(backgroundRouteWithConsent({ route: 'cloud', cloudConsent: false, localSpeechReady: true }), 'device');
    // Routes that never touch the cloud are not affected by the permission.
    assert.equal(backgroundRouteWithConsent({ route: 'device', cloudConsent: false, localSpeechReady: false }), 'device');
    assert.equal(backgroundRouteWithConsent({ route: null, cloudConsent: false, localSpeechReady: false }), null);
});

test('a missing permission in a silent retry is "consent", a "no" to the question stays "declined"', () => {
    const base = { offline: false, networkError: false, limitOrAuth: false, modelRequired: false, cloudRefused: true };
    assert.equal(recordingFailureFor({ ...base, consentAsked: false }), 'consent');
    assert.equal(recordingFailureFor({ ...base, consentAsked: true }), 'declined');
    // Callers that do not say: the person was asked (the recording flow).
    assert.equal(recordingFailureFor(base), 'declined');
    assert.equal(isRecordingFailure('consent'), true);
    // The background's own attempt that ran into a missing permission.
    assert.equal(classifyAttempt({ success: false, cloudConsentMissing: true, networkError: false, offline: false, limitOrAuth: false }).failure, 'consent');
});

test('a recording waiting for the permission shows as audio only, with the same choices as a refusal', () => {
    const env = { activeRecordingIds: new Set(), offline: false, canTranscribeOnDevice: false };
    const item = { noteId: 'n1', recordingId: 'r1', failure: 'consent' };
    assert.equal(recordingStatusOf(item, env), 'audioOnly');
    assert.equal(recordingStatusOf(item, { ...env, offline: true }), 'audioOnly');
    assert.equal(recordingStatusOf(item, { ...env, activeRecordingIds: new Set(['r1']) }), 'transcribing');
    assert.equal(noteRecordingStatuses({ ...env, pending: [item] }).get('n1'), 'audioOnly');
});

test('a recording waiting for the permission is not polled: the queue timer stops', () => {
    const waiting = { noteId: 'n1', recordingId: 'r1', variantId: 'original', failure: 'consent' };
    assert.equal(isBackgroundRetryable(waiting), false);
    assert.deepEqual(selectBackgroundRetryJobs([waiting], { now: 0, backoff: new Map(), busyRecordingIds: new Set(), openNoteIds: new Set() }), []);
    assert.equal(nextPassDelay([waiting], { backoff: new Map(), now: 0, pollStep: 0 }), null);
    // Once its mark goes (permission given or model ready) it is polled again like any queued one.
    const resumed = { ...waiting, failure: undefined };
    assert.equal(isBackgroundRetryable(resumed), true);
    assert.equal(typeof nextPassDelay([resumed], { backoff: new Map(), now: 0, pollStep: 0 }), 'number');
});

test('the wait ends when the permission is given or the model is ready', () => {
    assert.equal(consentWaitEnded({ cloudConsent: false, localSpeechReady: false }), false);
    assert.equal(consentWaitEnded({ cloudConsent: true, localSpeechReady: false }), true);
    assert.equal(consentWaitEnded({ cloudConsent: false, localSpeechReady: true }), true);
});

test('the note retries a waiting recording in the cloud once permitted, else on the phone, else not at all', () => {
    assert.equal(consentWaitRetryRoute({ cloudConsent: true, localSpeechReady: false }), 'cloud');
    assert.equal(consentWaitRetryRoute({ cloudConsent: true, localSpeechReady: true }), 'cloud');
    assert.equal(consentWaitRetryRoute({ cloudConsent: false, localSpeechReady: true }), 'device');
    assert.equal(consentWaitRetryRoute({ cloudConsent: false, localSpeechReady: false }), null);
    // Unlike a waiting one, a declined recording never goes to the cloud after a later permission.
    assert.equal(declinedRetryRoute({ localSpeechReady: false }), null);
});
