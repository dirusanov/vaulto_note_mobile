/**
 * AI checklists: repeated items appear once, empty ones go, and for a list made
 * from the note items it never mentioned are dropped ("buy milk" came back as
 * "milk, milk, dairy", Reddit review 2026-12-18). Plans keep their new items.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
    cleanChecklistMarkdown,
    dedupeChecklistItems,
    checklistItemKey,
} = require('../.test-build/checklistCommand/utils/checklistCleanup');

const fromText = (markdown, source) => cleanChecklistMarkdown(markdown, { mode: 'fromText', source });

test('"buy milk" becomes one item, not "milk, milk, dairy"', () => {
    assert.equal(fromText('- [ ] milk\n- [ ] Milk.\n- [ ] dairy', 'buy milk'), '- [ ] milk');
    assert.equal(fromText('- [ ] Buy milk', 'buy milk'), '- [ ] Buy milk');
});

test('Russian repeats differing in case, punctuation and ending are one item', () => {
    assert.equal(
        fromText('- [ ] молоко\n- [ ] хлеб\n- [ ] Молоко.', 'молоко, хлеб, молоко'),
        '- [ ] молоко\n- [ ] хлеб',
    );
    assert.equal(checklistItemKey('молока'), checklistItemKey('Молоко!'));
    assert.equal(checklistItemKey('the apples'), checklistItemKey('Apple'));
});

test('mixed languages: translations are not repeats, the same word is', () => {
    assert.equal(
        fromText('- [ ] молоко\n- [ ] milk\n- [ ] Milk\n- [ ] хлеб', 'молоко, milk и хлеб'),
        '- [ ] молоко\n- [ ] milk\n- [ ] хлеб',
    );
});

test('ticks survive: a ticked repeat ticks the kept item, a ticked item is never dropped', () => {
    assert.equal(fromText('- [ ] milk\n- [x] milk\n- [ ] bread', 'milk bread'), '- [x] milk\n- [ ] bread');
    assert.equal(fromText('- [x] Call mom\n- [ ] milk', 'milk'), '- [x] Call mom\n- [ ] milk');
});

test('empty items go', () => {
    assert.equal(fromText('- [ ] milk\n- [ ]\n- [ ] ...\n-', 'milk'), '- [ ] milk');
});

test('a grounded word in another form keeps the item', () => {
    assert.equal(
        fromText('- [ ] Купить молоко\n- [ ] Хлеб', 'надо молока купить и хлеба'),
        '- [ ] Купить молоко\n- [ ] Хлеб',
    );
    assert.equal(fromText('- [ ] Buy apples\n- [ ] Fruit', 'buy an apple'), '- [ ] Buy apples');
});

test('nothing is dropped when no item is grounded (the list would be empty)', () => {
    assert.equal(fromText('- [ ] dairy\n- [ ] snacks', 'buy milk'), '- [ ] dairy\n- [ ] snacks');
});

test('plan mode removes repeats but keeps new items', () => {
    const plan = '- [ ] Book flights\n- [ ] Reserve a hotel\n- [ ] book flights\n- [ ] Pack';
    assert.equal(
        cleanChecklistMarkdown(plan, { mode: 'plan', source: 'plan a trip to Paris' }),
        '- [ ] Book flights\n- [ ] Reserve a hotel\n- [ ] Pack',
    );
});

test('headings and separate groups stay; repeats are compared within a group', () => {
    const md = '## Store\n- [ ] milk\n- [ ] milk\n\n## Pharmacy\n- [ ] milk\n- [ ] aspirin';
    assert.equal(
        fromText(md, 'store: milk; pharmacy: milk, aspirin'),
        '## Store\n- [ ] milk\n\n## Pharmacy\n- [ ] milk\n- [ ] aspirin',
    );
});

test('a dropped repeat takes its sub-items with it', () => {
    const md = '- [ ] milk\n- [ ] Milk\n  - [ ] 2 liters\n- [ ] bread';
    assert.equal(fromText(md, 'milk 2 liters, bread'), '- [ ] milk\n- [ ] bread');
});

test('plain bullet lists are cleaned too', () => {
    assert.equal(
        cleanChecklistMarkdown('- молоко\n- молоко\n- хлеб', { mode: 'plan' }),
        '- молоко\n- хлеб',
    );
});

test('on-device agent items: repeats and empty items go', () => {
    assert.deepEqual(dedupeChecklistItems(['молоко', 'Молоко.', '', 'хлеб', 'milk']), ['молоко', 'хлеб', 'milk']);
});
