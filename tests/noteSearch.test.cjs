const test = require('node:test');
const assert = require('node:assert/strict');
const {
    queryTerms,
    rankNotesForQuestion,
    excerptForQuestion,
    buildNoteSources,
    formatSourcesForModel,
} = require('../.test-build/search/noteSearch');

const notes = [
    { id: 'a', title: 'Groceries', text: 'milk, bread, eggs and coffee', updatedAt: '2026-09-01' },
    { id: 'b', title: 'Встреча с командой', text: 'Запуск переносим на четверг. Маркетингу нужна неделя.', updatedAt: '2026-09-20' },
    { id: 'c', title: 'Trip', text: 'Book the hotel in Lisbon and the flight on Friday', updatedAt: '2026-09-25' },
];

test('stopwords are dropped and words are stemmed', () => {
    assert.deepEqual(queryTerms('What did I plan for the Lisbon trip?'), ['plan', 'lisbon', 'trip']);
    assert.deepEqual(queryTerms('Когда запуск продукта?'), ['запуск', 'проду']);
});

test('ranking finds inflected Russian and English matches', () => {
    assert.equal(rankNotesForQuestion(notes, 'на какой день перенесли запуска?')[0].id, 'b');
    assert.equal(rankNotesForQuestion(notes, 'hotel booking in lisbon')[0].id, 'c');
    assert.equal(rankNotesForQuestion(notes, 'do I need to buy coffee')[0].id, 'a');
});

test('matches come first, then recent notes fill the free slots', () => {
    assert.deepEqual(rankNotesForQuestion(notes, 'hotel booking in lisbon').map((r) => r.id), ['c', 'b', 'a']);
    assert.deepEqual(rankNotesForQuestion(notes, 'do I need to buy coffee', 2).map((r) => r.id), ['a', 'c']);
});

test('broad questions fall back to the most recent notes', () => {
    assert.deepEqual(rankNotesForQuestion(notes, 'what did I do?').map((r) => r.id), ['c', 'b', 'a']);
    assert.deepEqual(rankNotesForQuestion(notes, 'zebra quantum', 2).map((r) => r.id), ['c', 'b']);
});

test('long notes contribute the passage around the match', () => {
    const long = `${'filler '.repeat(400)}the passport is in the blue drawer ${'filler '.repeat(400)}`;
    const excerpt = excerptForQuestion(long, 'where is my passport', 300);
    assert.ok(excerpt.includes('passport'));
    assert.ok(excerpt.startsWith('…'));
    assert.ok(excerpt.length <= 310);
});

test('sources are numbered, budgeted and formatted for the model', () => {
    const sources = buildNoteSources(notes, 'lisbon hotel', { limit: 2 });
    assert.equal(sources[0].id, 'c');
    assert.equal(sources[0].index, 1);
    assert.ok(formatSourcesForModel(sources).startsWith('[1] Trip\nBook the hotel'));
});

test('list search matches every word, in any order and inflection, not markup', () => {
    const { listSearchTerms, matchesListQuery } = require('../.test-build/search/noteSearch');
    const text = 'Встреча с командой\nЗапуск переносим на четверг. Tom & Jerry ёлка';
    assert.ok(matchesListQuery(text, listSearchTerms('четверг запуска')));
    assert.ok(matchesListQuery(text, listSearchTerms('Tom Jerry')));
    assert.ok(matchesListQuery(text, listSearchTerms('елка')));
    assert.ok(!matchesListQuery(text, listSearchTerms('четверг пятница')));
    assert.ok(!matchesListQuery(text, listSearchTerms('strong')));
    assert.ok(matchesListQuery(text, listSearchTerms('   ')));
    assert.deepEqual(listSearchTerms('Meetings meetings'), ['meet']);
});

test('list search cuts only real endings: a typo does not match a shorter name (P3-13)', () => {
    const { listSearchTerms, matchesListQuery } = require('../.test-build/search/noteSearch');
    const text = 'Call Anna about the meeting. Встреча с командой, запуск в четверг';
    assert.ok(!matchesListQuery(text, listSearchTerms('annazz')));
    assert.ok(matchesListQuery(text, listSearchTerms('Anna')));
    assert.ok(matchesListQuery(text, listSearchTerms('meetings')));
    assert.ok(matchesListQuery(text, listSearchTerms('командами')));
    assert.ok(matchesListQuery(text, listSearchTerms('запуска')));
    assert.ok(matchesListQuery(text, listSearchTerms('четверга')));
    assert.ok(!matchesListQuery(text, listSearchTerms('командировка')));
});

test('search highlights split the text into matching pieces', () => {
    const { splitSearchHighlights } = require('../.test-build/search/noteSearch');
    assert.deepEqual(splitSearchHighlights('Call Anna, anna', ['anna']), [
        { text: 'Call ', match: false },
        { text: 'Anna', match: true },
        { text: ', ', match: false },
        { text: 'anna', match: true },
    ]);
    assert.deepEqual(splitSearchHighlights('Ёлка', ['елк']), [{ text: 'Ёлк', match: true }, { text: 'а', match: false }]);
    assert.deepEqual(splitSearchHighlights('text', []), [{ text: 'text', match: false }]);
});

test('answer citations become superscripts that match the source chips', () => {
    const { renderAnswerCitations } = require('../.test-build/search/noteSearch');
    assert.deepEqual(renderAnswerCitations('Buy milk and bread [1].', 2), { text: 'Buy milk and bread¹.', cited: [1] });
    assert.deepEqual(renderAnswerCitations('Hotel [2], flight [1, 2]', 2), { text: 'Hotel², flight¹,²', cited: [2, 1] });
    assert.equal(renderAnswerCitations('Launch moved [1][2].', 2).text, 'Launch moved¹,².');
    assert.equal(renderAnswerCitations('Thursday [1-3]', 3).text, 'Thursday¹,²,³');
    // On-device models: other bracket styles and numbers that match no excerpt.
    assert.deepEqual(renderAnswerCitations('Четверг【1】 и пятница [Note 2] [7]', 2), { text: 'Четверг¹ и пятница²', cited: [1, 2] });
    assert.deepEqual(renderAnswerCitations('Nothing about that [1]', 0), { text: 'Nothing about that', cited: [] });
});

test('citation-only lines are dropped, links and checkboxes are kept', () => {
    const { renderAnswerCitations } = require('../.test-build/search/noteSearch');
    assert.equal(renderAnswerCitations('- milk [1]\n- eggs\n\nSources: [1], [2]', 2).text, '- milk¹\n- eggs');
    assert.equal(renderAnswerCitations('Coffee.\n[1]', 1).text, 'Coffee.');
    assert.equal(renderAnswerCitations('See [1](https://example.com) and - [ ] task', 1).text, 'See [1](https://example.com) and - [ ] task');
    assert.equal(renderAnswerCitations('Notes:\n- milk', 1).text, 'Notes:\n- milk');
});

test('searchSnippet shows the line a word was found on when the card does not', () => {
    const { searchSnippet, listSearchTerms } = require('../.test-build/search/noteSearch.js');
    const text = 'Groceries for the week\nMilk, bread\nCall the plumber about the leaking kitchen tap before Friday evening, he said mornings are busy';
    const snippet = searchSnippet(text, listSearchTerms('plumber'), 'Groceries for the week\nMilk, bread');
    assert.ok(snippet && snippet.includes('plumber'), snippet);
    assert.ok(!snippet.includes('\n'));
    // Already visible: nothing extra.
    assert.equal(searchSnippet(text, listSearchTerms('milk'), 'Groceries for the week\nMilk, bread'), null);
    // No match at all.
    assert.equal(searchSnippet(text, listSearchTerms('zebra'), ''), null);
    // Long line: cut around the match on word boundaries, with ellipses.
    const long = `${'word '.repeat(40)}Anna invoice ${'tail '.repeat(40)}`;
    const cut = searchSnippet(long, listSearchTerms('invoice'), '');
    assert.ok(cut.startsWith('…') && cut.endsWith('…') && cut.includes('invoice'), cut);
    assert.ok(cut.length <= 115, String(cut.length));
    // Russian with ё.
    assert.ok(searchSnippet('Список\nЕщё позвонить Алёне', listSearchTerms('алене'), 'Список').includes('Алёне'));
});
