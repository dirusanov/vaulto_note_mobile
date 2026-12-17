const test = require('node:test');
const assert = require('node:assert/strict');
const { cloudMinutesNotice, cloudPlanOf, cloudNextOf } = require('../.test-build/proTrial/cloudMinutes.js');

const NOTE = 5 * 60;
const MEETING = 60 * 60;
const base = (over = {}) => ({
    profile: { transcription_remaining_seconds: 30 * 60, transcription_total_seconds: 30 * 60, plan: 'free' },
    isGuest: false,
    route: 'cloud',
    fallbackReady: false,
    recordedSeconds: 0,
    limitSeconds: NOTE,
    ...over,
});
const withLeft = (seconds, extra = {}) => ({ transcription_remaining_seconds: seconds, transcription_total_seconds: 30 * 60, plan: 'free', ...extra });

test('a normal balance says nothing', () => {
    assert.equal(cloudMinutesNotice(base()), null);
    assert.equal(cloudMinutesNotice(base({ profile: withLeft(NOTE) })), null);
});

test('Pro with a large balance says nothing, even for a meeting', () => {
    const pro = { transcription_remaining_seconds: 480 * 60, transcription_total_seconds: 500 * 60, plan: 'pro', is_pro: true };
    assert.equal(cloudMinutesNotice(base({ profile: pro, limitSeconds: MEETING })), null);
    assert.equal(cloudMinutesNotice(base({ profile: pro, recordedSeconds: 59 * 60, limitSeconds: MEETING })), null);
});

test('an unlimited allowance says nothing', () => {
    const unlimited = { transcription_remaining_seconds: 100, transcription_total_seconds: 400000 };
    assert.equal(cloudMinutesNotice(base({ profile: unlimited })), null);
});

test('only Vaulto cloud speech spends minutes', () => {
    for (const route of ['device', 'device_private', 'device_offline', 'later', 'audio_only', 'custom', null]) {
        assert.equal(cloudMinutesNotice(base({ route, profile: withLeft(0) })), null, String(route));
    }
});

test('no profile or no balance field says nothing', () => {
    assert.equal(cloudMinutesNotice(base({ profile: null })), null);
    assert.equal(cloudMinutesNotice(base({ profile: { transcription_total_seconds: 600 } })), null);
});

test('less than a recording of time left is said before recording', () => {
    assert.deepEqual(cloudMinutesNotice(base({ profile: withLeft(150) })), { kind: 'low', minutes: 2, next: 'model_or_pro' });
    // Under the 5-minute note limit but above 3 minutes still counts.
    assert.deepEqual(cloudMinutesNotice(base({ profile: withLeft(4 * 60 + 30) })), { kind: 'low', minutes: 4, next: 'model_or_pro' });
    // Under a minute: 0 whole minutes, the UI says "<1".
    assert.deepEqual(cloudMinutesNotice(base({ profile: withLeft(40) })), { kind: 'low', minutes: 0, next: 'model_or_pro' });
});

test('a meeting warns while the balance is shorter than an hour', () => {
    assert.deepEqual(cloudMinutesNotice(base({ profile: withLeft(25 * 60), limitSeconds: MEETING })), { kind: 'low', minutes: 25, next: 'model_or_pro' });
});

test('what comes next follows the plan and the phone model', () => {
    assert.equal(cloudMinutesNotice(base({ profile: withLeft(120), fallbackReady: true })).next, 'device');
    assert.equal(cloudMinutesNotice(base({ profile: withLeft(120), isGuest: true })).next, 'model_or_sign_in');
    assert.equal(cloudMinutesNotice(base({ profile: withLeft(120, { plan: 'pro', is_pro: true }) })).next, 'model');
    assert.equal(cloudMinutesNotice(base({ profile: withLeft(120, { plan: 'pro', is_pro: true, is_pro_trial: true }) })).next, 'model_or_pro');
});

test('used-up minutes are said before recording', () => {
    assert.deepEqual(cloudMinutesNotice(base({ profile: withLeft(0) })), { kind: 'used_up', next: 'model_or_pro' });
    assert.deepEqual(cloudMinutesNotice(base({ profile: withLeft(-5), fallbackReady: true })), { kind: 'used_up', next: 'device' });
});

test('the recording passing the balance switches to the over line', () => {
    const left = withLeft(150);
    assert.equal(cloudMinutesNotice(base({ profile: left, recordedSeconds: 150 })).kind, 'low');
    assert.deepEqual(cloudMinutesNotice(base({ profile: left, recordedSeconds: 151, fallbackReady: true })), { kind: 'over', minutes: 2, next: 'device' });
});

test('a clip up to a minute still goes to the cloud on any balance (gateway grace)', () => {
    const left = withLeft(20);
    assert.equal(cloudMinutesNotice(base({ profile: left, recordedSeconds: 60 })).kind, 'low');
    assert.equal(cloudMinutesNotice(base({ profile: left, recordedSeconds: 61 })).kind, 'over');
});

test('plan and next helpers', () => {
    assert.equal(cloudPlanOf(null, true), 'guest');
    assert.equal(cloudPlanOf({ plan: 'free' }, false), 'free');
    assert.equal(cloudPlanOf({ plan: 'PRO' }, false), 'pro');
    assert.equal(cloudPlanOf({ is_pro: true, is_pro_trial: true }, false), 'trial');
    assert.equal(cloudNextOf('pro', true), 'device');
});
