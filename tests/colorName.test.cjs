const test = require('node:test');
const assert = require('node:assert/strict');
const { colorNameParts } = require('../.test-build/colorName/colorName.js');

const name = (hex) => {
    const parts = colorNameParts(hex);
    return parts ? [parts.shade, parts.family].filter(Boolean).join(' ') : null;
};

test('palette colours get plain names, not hex codes', () => {
    assert.equal(name('#1D1D1F'), 'black');
    assert.equal(name('#FFFFFF'), 'white');
    assert.equal(name('#5F6368'), 'dark gray');
    assert.equal(name('#9AA0A6'), 'light gray');
    assert.equal(name('#E53935'), 'red');
    assert.equal(name('#B71C1C'), 'dark red');
    assert.equal(name('#1E88E5'), 'blue');
    assert.equal(name('#3949AB'), 'indigo');
    assert.equal(name('#43A047'), 'green');
    assert.equal(name('#FDD835'), 'yellow');
    assert.equal(name('#FB8C00'), 'orange');
    assert.equal(name('#6D4C41'), 'brown');
    assert.equal(name('#8E24AA'), 'purple');
    assert.equal(name('#D81B60'), 'pink');
});

test('every palette colour has a name; garbage gets none', () => {
    const palette = ['#1D1D1F', '#5F6368', '#9AA0A6', '#FFFFFF', '#B71C1C', '#E53935', '#F06292', '#D81B60',
        '#8E24AA', '#5E35B1', '#3949AB', '#1E88E5', '#039BE5', '#00ACC1', '#00897B', '#43A047',
        '#7CB342', '#C0CA33', '#FDD835', '#FFB300', '#FB8C00', '#F4511E', '#6D4C41', '#A1887F'];
    for (const hex of palette) assert.ok(colorNameParts(hex), hex);
    assert.equal(colorNameParts('not a colour'), null);
    assert.equal(name('#fff'), 'white');
});
