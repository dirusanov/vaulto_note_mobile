const test = require('node:test');
const assert = require('node:assert/strict');
const {
    isThemePreference,
    resolveScheme,
    appearanceSchemeFor,
} = require('../.test-build/themeLayout/theme/themePreference.js');

test('only the three Settings choices are accepted as a stored theme', () => {
    assert.equal(isThemePreference('system'), true);
    assert.equal(isThemePreference('light'), true);
    assert.equal(isThemePreference('dark'), true);
    assert.equal(isThemePreference(null), false);
    assert.equal(isThemePreference('Dark'), false);
    assert.equal(isThemePreference(undefined), false);
});

test('an explicit choice wins over the system scheme', () => {
    assert.equal(resolveScheme('dark', 'light'), 'dark');
    assert.equal(resolveScheme('light', 'dark'), 'light');
});

test('"System" follows the system scheme and falls back to light when unknown', () => {
    assert.equal(resolveScheme('system', 'dark'), 'dark');
    assert.equal(resolveScheme('system', 'light'), 'light');
    assert.equal(resolveScheme('system', null), 'light');
    assert.equal(resolveScheme('system', undefined), 'light');
});

test('"System" hands the scheme back to the OS instead of pinning the current one', () => {
    assert.equal(appearanceSchemeFor('system'), 'unspecified');
    assert.equal(appearanceSchemeFor('dark'), 'dark');
    assert.equal(appearanceSchemeFor('light'), 'light');
});

const { notesGridLayout, GRID_MAX_WIDTH } = require('../.test-build/themeLayout/utils/notesGridLayout.js');

const CHROME = 32; // 16 dp screen padding on each side, no side insets

test('phones keep two full-width columns, however few notes there are', () => {
    for (const noteCount of [0, 1, 2, 9]) {
        const grid = notesGridLayout({ windowWidth: 412, horizontalChrome: CHROME, fontScale: 1, noteCount });
        assert.deepEqual(grid, { columnCount: 2, usedColumns: 2, width: 380 });
    }
});

test('large text gives a phone one column and a tablet one fewer', () => {
    assert.equal(notesGridLayout({ windowWidth: 412, horizontalChrome: CHROME, fontScale: 1.3, noteCount: 5 }).columnCount, 1);
    assert.equal(notesGridLayout({ windowWidth: 1280, horizontalChrome: CHROME, fontScale: 2, noteCount: 5 }).columnCount, 3);
});

test('a full tablet grid spans the window up to the maximum width', () => {
    const portrait = notesGridLayout({ windowWidth: 800, horizontalChrome: CHROME, fontScale: 1, noteCount: 10 });
    assert.deepEqual(portrait, { columnCount: 3, usedColumns: 3, width: 768 });
    const landscape = notesGridLayout({ windowWidth: 1280, horizontalChrome: CHROME, fontScale: 1, noteCount: 10 });
    assert.deepEqual(landscape, { columnCount: 4, usedColumns: 4, width: GRID_MAX_WIDTH });
});

test('a sparse tablet grid draws only the filled columns at the same card width', () => {
    const grid = notesGridLayout({ windowWidth: 1280, horizontalChrome: CHROME, fontScale: 1, noteCount: 2 });
    assert.equal(grid.columnCount, 4);
    assert.equal(grid.usedColumns, 2);
    assert.equal(grid.width, GRID_MAX_WIDTH / 2);
    const single = notesGridLayout({ windowWidth: 800, horizontalChrome: CHROME, fontScale: 1, noteCount: 1 });
    assert.equal(single.usedColumns, 1);
    assert.equal(single.width, 256);
});
