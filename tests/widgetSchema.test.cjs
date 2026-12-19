const test = require('node:test');
const assert = require('node:assert/strict');
const schema = require('../.test-build/widgets/widgets/widgetSchema.js');
const runtime = require('../.test-build/widgets/widgets/widgetRuntime.js');
const templates = require('../.test-build/widgets/widgets/widgetTemplates.js');

const { validateWidgetSchema, parseWidgetReply, actionHref, fitSize } = schema;

const ok = (input) => {
    const result = validateWidgetSchema(input);
    assert.equal(result.ok, true, JSON.stringify(result));
    return result;
};

test('a full reply from the AI is accepted and normalised', () => {
    const { schema: s } = ok({
        v: 1, title: 'Отпуск', size: 'small', background: 'dark', accent: 'green',
        blocks: [
            { type: 'countdown', date: '2027-07-01', label: 'до отпуска' },
            { type: 'buttons', buttons: [{ label: 'Записать', action: { kind: 'record', tag: '#Отпуск' } }] },
        ],
    });
    assert.equal(s.v, 1);
    assert.equal(s.background, 'dark');
    assert.equal(s.accent, '#22A35A');
    assert.equal(s.blocks[0].type, 'countdown');
    assert.equal(s.blocks[0].mode, 'until');
    assert.equal(s.blocks[0].repeat, 'none');
    assert.deepEqual(s.blocks[1].buttons[0].action, { kind: 'record', tag: 'отпуск' });
    assert.equal(s.blocks[1].buttons[0].icon, 'mic');
    assert.deepEqual(s.blocks.map(b => b.id), ['b1', 'b2']);
});

test('unknown blocks, fields and actions are dropped, never passed on', () => {
    const { schema: s, warnings } = ok({
        title: 'x',
        script: 'alert(1)',
        blocks: [
            { type: 'html', html: '<script>alert(1)</script>' },
            { type: 'text', text: 'hello', onClick: 'eval()' },
            { type: 'buttons', buttons: [
                { label: 'js', action: { kind: 'url', url: 'javascript:alert(1)' } },
                { label: 'intent', action: { kind: 'url', url: 'intent://scan/#Intent;scheme=zxing;end' } },
                { label: 'file', action: { kind: 'url', url: 'file:///sdcard/x' } },
                { label: 'ok', action: { kind: 'url', url: 'https://example.com/a?b=c' } },
            ] },
        ],
    });
    assert.equal(s.script, undefined);
    assert.equal(s.blocks.length, 2);
    assert.equal(s.blocks[0].onClick, undefined);
    assert.equal(s.blocks[1].buttons.length, 1);
    assert.equal(s.blocks[1].buttons[0].action.url, 'https://example.com/a?b=c');
    assert.ok(warnings.some(w => w.code === 'unknown_block'));
    assert.equal(warnings.filter(w => w.code === 'bad_action').length, 3);
});

test('nothing usable is an error, as is another schema version', () => {
    assert.equal(validateWidgetSchema(null).ok, false);
    assert.equal(validateWidgetSchema({ blocks: [] }).ok, false);
    assert.equal(validateWidgetSchema({ blocks: [{ type: 'weather' }] }).ok, false);
    assert.equal(validateWidgetSchema({ v: 2, blocks: [{ type: 'text', text: 'a' }] }).ok, false);
});

test('texts are cleaned and cut, control and bidi characters removed', () => {
    const { schema: s } = ok({ title: 'a'.repeat(100), blocks: [{ type: 'text', text: 'x\u202Ey\u0007z\n\n second line' }] });
    assert.equal(s.title.length, 40);
    assert.equal(s.blocks[0].text, 'xyz second line');
});

test('countdown dates must be real calendar dates', () => {
    assert.equal(validateWidgetSchema({ blocks: [{ type: 'countdown', date: '2027-02-30' }] }).ok, false);
    assert.equal(validateWidgetSchema({ blocks: [{ type: 'countdown', date: 'next friday' }] }).ok, false);
    const { schema: s } = ok({ blocks: [{ type: 'days_since', date: '2026-1-5' }] });
    assert.equal(s.blocks[0].date, '2026-01-05');
    assert.equal(s.blocks[0].mode, 'since');
});

test('counters and checklists keep their limits and given ids', () => {
    const { schema: s } = ok({ blocks: [
        { type: 'counter', id: 'water', label: 'Вода', step: '2', goal: 8, reset: 'DAILY' },
        { type: 'counter', id: 'water', label: 'dup', step: 99999 },
        { type: 'checklist', items: Array.from({ length: 20 }, (_, i) => `item ${i}`) },
    ] });
    assert.equal(s.blocks[0].id, 'water');
    assert.equal(s.blocks[0].step, 2);
    assert.equal(s.blocks[0].reset, 'daily');
    assert.notEqual(s.blocks[1].id, 'water');
    assert.equal(s.blocks[1].step, 1000);
    assert.equal(s.blocks[2].items.length, 8);
});

test('at most six blocks and four buttons', () => {
    const { schema: s } = ok({
        blocks: [
            { type: 'buttons', buttons: Array.from({ length: 6 }, () => ({ action: { kind: 'new' } })) },
            ...Array.from({ length: 9 }, (_, i) => ({ type: 'text', text: `t${i}` })),
        ],
    });
    assert.equal(s.blocks.length, 6);
    assert.equal(s.blocks[0].buttons.length, 4);
});

test('the size grows when the blocks do not fit', () => {
    const { schema: s, warnings } = ok({ size: 'small', blocks: [{ type: 'checklist', items: ['a', 'b', 'c', 'd', 'e', 'f'] }] });
    assert.equal(s.size, 'large');
    assert.ok(warnings.some(w => w.code === 'size_grown'));
    assert.equal(fitSize([{ type: 'text', size: 'm' }], 'large'), 'large');
});

test('app actions need a package name, web blocks need https and a plain path', () => {
    const { schema: s } = ok({ blocks: [
        { type: 'buttons', buttons: [
            { label: 'Spotify', action: { kind: 'app', package: 'com.spotify.music' } },
            { label: 'bad', action: { kind: 'app', package: 'rm -rf /' } },
        ] },
        { type: 'web', url: 'https://api.open-meteo.com/v1/forecast?latitude=55.75&longitude=37.62&current=temperature_2m', path: '$.current.temperature_2m', suffix: '°C', decimals: 0 },
        { type: 'web', url: 'http://insecure.example.com/x.json', path: 'a' },
        { type: 'web', url: 'https://example.com/x.json', path: 'a; drop' },
    ] });
    assert.equal(s.blocks[0].buttons.length, 1);
    assert.equal(s.blocks[1].type, 'web');
    assert.equal(s.blocks[1].path, 'current.temperature_2m');
    assert.equal(s.blocks.length, 2);
});

test('replies wrapped in text or code fences are parsed', () => {
    const reply = 'Here you go:\n```json\n{"widget": {"title": "A {b}", "blocks": [{"type": "text", "text": "say \\"hi\\" }"}]}}\n```\nEnjoy';
    const result = parseWidgetReply(reply);
    assert.equal(result.ok, true);
    assert.equal(result.schema.title, 'A {b}');
    assert.equal(result.schema.blocks[0].text, 'say "hi" }');
    assert.equal(parseWidgetReply('sorry, I cannot').ok, false);
});

test('the part that cannot be built is kept to tell the person', () => {
    const { schema: s } = ok({ unsupported: 'Live stock prices need a key', blocks: [{ type: 'text', text: 'a' }] });
    assert.equal(s.unsupported, 'Live stock prices need a key');
});

test('protected notes only with an explicit switch; privacy defaults to titles', () => {
    assert.equal(ok({ includeProtected: 'yes', blocks: [{ type: 'notes' }] }).schema.includeProtected, undefined);
    assert.equal(ok({ includeProtected: true, blocks: [{ type: 'notes' }] }).schema.includeProtected, true);
    assert.equal(ok({ privacy: 'counts', blocks: [{ type: 'notes' }] }).schema.privacy, 'counts');
    assert.equal(ok({ blocks: [{ type: 'notes' }] }).schema.privacy, 'titles');
});

test('buttons open Vaulto deep links with their parameters encoded', () => {
    assert.equal(actionHref({ kind: 'record', tag: 'покупки' }), 'vaultonote://record?tag=%D0%BF%D0%BE%D0%BA%D1%83%D0%BF%D0%BA%D0%B8');
    assert.equal(actionHref({ kind: 'new' }), 'vaultonote://new');
    assert.equal(actionHref({ kind: 'ask', question: 'What & why?' }), 'vaultonote://ask?q=What%20%26%20why%3F');
    assert.equal(actionHref({ kind: 'tag', tag: 'work' }), 'vaultonote://tag/work');
    assert.equal(actionHref({ kind: 'note', id: 'abc-1' }), 'vaultonote://note/abc-1');
    assert.equal(actionHref({ kind: 'url', url: 'https://x.org' }), 'https://x.org');
    assert.equal(actionHref({ kind: 'app', package: 'com.a.b' }), 'package:com.a.b');
    assert.equal(actionHref({ kind: 'home' }), 'vaultonote://home');
});

// ─── runtime (mirrored by AiWidgetRenderer.kt) ──────────────────────────────

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0);

test('countdown: days left, passed dates, yearly anniversaries', () => {
    assert.equal(runtime.countdownDays({ date: '2026-12-31', mode: 'until', repeat: 'none' }, at(2026, 12, 19)), 12);
    assert.equal(runtime.countdownDays({ date: '2026-12-19', mode: 'until', repeat: 'none' }, at(2026, 12, 19, 23)), 0);
    assert.equal(runtime.countdownDays({ date: '2026-12-01', mode: 'until', repeat: 'none' }, at(2026, 12, 19)), 0);
    assert.equal(runtime.countdownPassed({ date: '2026-12-01', mode: 'until', repeat: 'none' }, at(2026, 12, 19)), true);
    assert.equal(runtime.countdownDays({ date: '1990-12-20', mode: 'until', repeat: 'yearly' }, at(2026, 12, 19)), 1);
    assert.equal(runtime.countdownDays({ date: '1990-12-18', mode: 'until', repeat: 'yearly' }, at(2026, 12, 19)), 364);
    assert.equal(runtime.countdownDays({ date: '2000-02-29', mode: 'until', repeat: 'yearly' }, at(2027, 2, 1)), 27);
    assert.equal(runtime.countdownDays({ date: '2026-12-01', mode: 'since', repeat: 'none' }, at(2026, 12, 19)), 18);
});

test('periods: a new day, Monday-based week and month start over', () => {
    assert.equal(runtime.periodKey('never', at(2026, 12, 19)), '');
    assert.equal(runtime.periodKey('daily', at(2026, 12, 19)), 'd2026-12-19');
    assert.notEqual(runtime.periodKey('daily', at(2026, 12, 19, 23)), runtime.periodKey('daily', at(2026, 12, 20, 0)));
    // 2026-12-20 is a Sunday, 2026-12-21 a Monday.
    assert.equal(runtime.periodKey('weekly', at(2026, 12, 14)), runtime.periodKey('weekly', at(2026, 12, 20)));
    assert.notEqual(runtime.periodKey('weekly', at(2026, 12, 20)), runtime.periodKey('weekly', at(2026, 12, 21)));
    assert.equal(runtime.periodKey('monthly', at(2026, 12, 1)), 'm2026-12');
});

test('quotes: one per day in turn, or the next one on tap', () => {
    const block = { items: ['a', 'b', 'c'], rotate: 'daily' };
    const first = runtime.quoteIndex(block, at(2026, 12, 19));
    assert.equal(runtime.quoteIndex(block, at(2026, 12, 20)), (first + 1) % 3);
    assert.equal(runtime.quoteIndex({ items: ['a', 'b', 'c'], rotate: 'tap' }, at(2026, 12, 19), 4), 1);
    assert.equal(runtime.quoteIndex({ items: ['a'], rotate: 'daily' }, at(2026, 12, 19)), 0);
});

test('web values: a path into JSON, numbers formatted', () => {
    const data = { current: { temperature_2m: -3.46 }, list: [{ name: 'x' }] };
    assert.equal(runtime.readJsonPath(data, 'current.temperature_2m'), -3.46);
    assert.equal(runtime.readJsonPath(data, 'list.0.name'), 'x');
    assert.equal(runtime.readJsonPath(data, 'list.x'), undefined);
    assert.equal(runtime.readJsonPath(data, '__proto__.polluted'), undefined);
    assert.equal(runtime.formatWebValue(-3.46, 0), '-3');
    assert.equal(runtime.formatWebValue(-3.46), '-3.46');
    assert.equal(runtime.formatWebValue({}), null);
});

// ─── templates (no AI) ──────────────────────────────────────────────────────

test('every template builds a valid widget from its defaults plus the required input', () => {
    const input = {
        countdown: { label: 'Отпуск', date: '2027-07-01' },
        since: { label: 'Не курю', date: '2026-01-01' },
        habit: { label: 'Вода' },
        checklist: { title: 'Утро', items: 'Зарядка\nДуш\nКофе' },
        quotes: { items: 'One\nTwo' },
        record: { tags: '#работа\nидеи' },
        tasks: { tag: 'покупки' },
        notes: {},
        clock: {},
    };
    for (const template of templates.WIDGET_TEMPLATES) {
        const result = templates.buildFromTemplate(template.id, input[template.id] ?? {});
        assert.equal(result.ok, true, `${template.id}: ${JSON.stringify(result)}`);
    }
    const habit = templates.buildFromTemplate('habit', { label: 'Вода', goal: '8' });
    assert.equal(habit.schema.blocks[0].goal, 8);
    assert.equal(habit.schema.blocks[0].reset, 'daily');
    const record = templates.buildFromTemplate('record', { tags: '#работа\nидеи' });
    assert.deepEqual(record.schema.blocks[0].buttons.map(b => b.action.tag), ['работа', 'идеи']);
});

test('a template without its required input fails instead of building an empty widget', () => {
    assert.equal(templates.buildFromTemplate('countdown', { label: 'x' }).ok, false);
    assert.equal(templates.buildFromTemplate('checklist', { title: '' }).ok, false);
    assert.equal(templates.buildFromTemplate('nope', {}).ok, false);
});

// ─── note snapshot and privacy ──────────────────────────────────────────────

const snap = require('../.test-build/widgets/widgets/widgetSnapshot.js');
const prompt = require('../.test-build/widgets/widgets/widgetPrompt.js');

const NOW = new Date(2026, 11, 19, 15, 0, 0).getTime();
const DAY = 86400000;
const note = (id, extra = {}) => ({
    id, title: `Note ${id}`, plain: `Note ${id}\ntext`, taskText: '', createdAt: NOW - DAY * 10, updatedAt: NOW - 1000,
    pinned: false, audioSeconds: 0, protected: false, hidden: false, localOnly: false, locked: false, deleted: false, ...extra,
});
const widget = (blocks, extra = {}) => validateWidgetSchema({ blocks, ...extra }).schema;

test('snapshot: protected, hidden, phone-only, locked and deleted notes stay off the home screen', () => {
    const notes = [
        note('a'), note('p', { protected: true }), note('h', { hidden: true }), note('l', { localOnly: true }),
        note('x', { locked: true }), note('d', { deleted: true }),
    ];
    const s = snap.buildWidgetSnapshot(widget([{ type: 'notes', limit: 6 }]), notes, [], { now: NOW, appLocked: false });
    assert.deepEqual(s.blocks.b1.rows.map(r => r.text), ['Note a']);
    const all = snap.buildWidgetSnapshot(widget([{ type: 'notes', limit: 6 }], { includeProtected: true }), notes, [], { now: NOW, appLocked: false });
    assert.deepEqual(all.blocks.b1.rows.map(r => r.text).sort(), ['Note a', 'Note h', 'Note l', 'Note p']);
});

test('snapshot: with the app lock only numbers, unless titles were allowed; "numbers only" never shows titles', () => {
    const notes = [note('a', { createdAt: NOW - 1000 })];
    const blocks = [{ type: 'notes' }, { type: 'stat', metric: 'notes_today' }];
    const locked = snap.buildWidgetSnapshot(widget(blocks), notes, [], { now: NOW, appLocked: true });
    assert.deepEqual(locked.blocks.b1, { locked: true });
    assert.equal(locked.blocks.b2.value, 1);
    const allowed = snap.buildWidgetSnapshot(widget(blocks, { titlesWhenLocked: true }), notes, [], { now: NOW, appLocked: true });
    assert.equal(allowed.blocks.b1.rows.length, 1);
    const counts = snap.buildWidgetSnapshot(widget(blocks, { privacy: 'counts' }), notes, [], { now: NOW, appLocked: false });
    assert.deepEqual(counts.blocks.b1, { locked: true });
});

test('snapshot: notes by tag and pinned first; tasks open only, by tag and due date', () => {
    const notes = [
        note('a', { plain: 'Shop #покупки', title: 'Shop', taskText: '- [ ] Молоко\n- [x] Хлеб\n- [ ] Сыр', updatedAt: NOW - 5000 }),
        note('b', { plain: 'Work #work', title: 'Work', taskText: '- [ ] Call Anna', pinned: true }),
    ];
    const s = snap.buildWidgetSnapshot(widget([
        { type: 'notes', tag: 'покупки' },
        { type: 'notes' },
        { type: 'tasks', tag: 'покупки' },
        { type: 'tasks', due: 'today' },
        { type: 'stat', metric: 'open_tasks' },
    ]), notes, [{ noteId: 'b', title: 'Call Anna', at: NOW + 3600000 }], { now: NOW, appLocked: false });
    assert.deepEqual(s.blocks.b1.rows.map(r => r.text), ['Shop']);
    assert.deepEqual(s.blocks.b2.rows.map(r => r.text), ['Work', 'Shop']);
    assert.deepEqual(s.blocks.b3.rows.map(r => r.text), ['Молоко', 'Сыр']);
    assert.equal(s.blocks.b3.rows[0].href, 'vaultonote://note/a');
    assert.deepEqual(s.blocks.b4.rows.map(r => r.text), ['Call Anna']);
    assert.equal(s.blocks.b5.value, 3);
});

test('snapshot: no note blocks, no snapshot; streak and voice minutes', () => {
    assert.equal(snap.buildWidgetSnapshot(widget([{ type: 'clock' }]), [note('a')], [], { now: NOW, appLocked: false }), null);
    const notes = [0, 1, 2, 4].map(d => note(`n${d}`, { createdAt: NOW - d * DAY, audioSeconds: 90 }));
    assert.equal(snap.statValue('streak_days', notes, [], NOW), 3);
    assert.equal(snap.statValue('voice_minutes_week', notes, [], NOW), 6);
    assert.equal(snap.statValue('notes_week', notes, [], NOW), 4);
});

test('the prompt carries the description and the current widget, never notes', () => {
    const instruction = prompt.buildWidgetInstruction(new Date(2026, 11, 19));
    assert.match(instruction, /Today is 2026-12-19/);
    assert.match(instruction, /"type":"countdown"/);
    const request = prompt.buildWidgetRequest('  добавь кнопку записи  ', widget([{ type: 'clock' }]));
    assert.match(request, /Current widget:/);
    assert.match(request, /Request: добавь кнопку записи$/);
    assert.equal(prompt.buildWidgetRequest('x'), 'Description: x');
    // The schema for the on-device model is itself valid JSON Schema-ish and lists every block type.
    assert.deepEqual(prompt.WIDGET_JSON_SCHEMA.properties.blocks.items.properties.type.enum, schema.WIDGET_BLOCK_TYPES);
});

test('a block list under a misnamed key (small models) is still found', () => {
    const { schema: s } = ok({ title: 'x', blocks: 2, blocks_list: [{ type: 'text', text: 'a' }, { type: 'clock' }] });
    assert.equal(s.blocks.length, 2);
});
