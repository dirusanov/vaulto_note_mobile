/**
 * The write race between a transcription and a suggested tag line: the tag
 * write was built from a base read before the transcript committed, and
 * written as-is it wiped the fresh transcript (the original's text read while
 * a version is on screen). The fix: writes to a variant run one at a time
 * through a queue, each write records what it committed, a save is claimed
 * synchronously, and a tag write is composed from the committed value inside
 * the queue instead of the stale base.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createVariantWriteQueue } = require('../.test-build/writeRace/variantWriteQueue');
const { withTagLine } = require('../.test-build/writeRace/tags');

// A small model of the screen's per-variant write path: a read resolves what
// the last write committed (lastWrittenContentRef), a write runs inside the
// variant's queue, records its text synchronously and claims its save before
// the store answers.
const createVariantWrites = () => {
    const queue = createVariantWriteQueue();
    const committed = { original: '<p></p>' };
    let savedClaim = '<p></p>';
    let store = '<p></p>';

    return {
        resolve: () => committed.original,
        saved: () => savedClaim,
        stored: () => store,
        write: (textOrCompose, { persist = true } = {}) => queue.enqueue('original', async () => {
            const text = typeof textOrCompose === 'function'
                ? textOrCompose(committed.original)
                : textOrCompose;
            if (text === committed.original) return false;
            committed.original = text;
            if (persist) {
                savedClaim = text; // claimed synchronously, before the store call
                await new Promise((resolve) => setTimeout(resolve, 5)); // the store call
                store = text;
            }
            return true;
        }),
    };
};

test('a tag write queued behind a transcription keeps both texts, tags last', async () => {
    const variant = createVariantWrites();

    // The transcription lands, but the flow has not awaited it yet: any base
    // read at this moment is the stale one.
    const transcriptWrite = variant.write('<p>Расшифровка встречи</p>');
    assert.equal(variant.resolve(), '<p></p>', 'the base read before the write commits is stale');

    // The write has started and claimed its save before the store answers...
    await Promise.resolve();
    assert.equal(variant.saved(), '<p>Расшифровка встречи</p>', 'the save is claimed before the store answers');
    // ...but the store call is still in flight.
    assert.equal(variant.stored(), '<p></p>');

    // The way the screen writes tags now: composed inside the write from the
    // text the previous write committed, never from the stale base.
    await variant.write((committed) => withTagLine(committed, ['работа']));
    await transcriptWrite;

    const final = variant.resolve();
    assert.ok(final.includes('Расшифровка встречи'), 'the fresh transcript survives');
    assert.ok(final.endsWith('<p>#работа</p>'), 'the tag line is the last paragraph');
    assert.equal(variant.stored(), final, 'the store ends up with the same text');
});

test('parallel writers to one variant run one at a time, in call order', async () => {
    const variant = createVariantWrites();

    // Both writers read the same base; without the queue the second would
    // write over the first one's result.
    const first = variant.write((committed) => `${committed}<p>Первый</p>`);
    const second = variant.write((committed) => `${committed}<p>Второй</p>`);
    await Promise.all([first, second]);

    assert.equal(variant.resolve(), '<p></p><p>Первый</p><p>Второй</p>');
});

test('a failed write reports to its caller and does not stall the queue', async () => {
    const variant = createVariantWrites();

    await assert.rejects(
        variant.write(() => { throw new Error('disk full'); }),
        /disk full/,
    );
    await variant.write('<p>Next</p>');

    assert.equal(variant.resolve(), '<p>Next</p>', 'the write after the failure still commits');
});

test('writes to different variants do not wait for each other', async () => {
    const queue = createVariantWriteQueue();
    const order = [];
    const slow = queue.enqueue('original', async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push('original');
    });
    const fast = queue.enqueue('variant-2', () => {
        order.push('variant-2');
        return Promise.resolve();
    });
    await Promise.all([slow, fast]);

    assert.deepEqual(order, ['variant-2', 'original']);
});
