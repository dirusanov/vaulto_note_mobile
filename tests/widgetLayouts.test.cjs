// Home-screen widgets are RemoteViews: the launcher refuses to inflate any class
// outside a short allow-list ("Can't load widget", InflateException "Class not
// allowed to be inflated android.view.View"). Checks every widget layout.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'layout');
// Allowed on every Android version this app supports (minSdk below 31: no Space,
// CheckBox, Switch, RadioButton; no View, ConstraintLayout or custom views ever).
const ALLOWED = new Set([
    'FrameLayout', 'LinearLayout', 'RelativeLayout', 'GridLayout',
    'AnalogClock', 'Button', 'Chronometer', 'ImageButton', 'ImageView', 'ProgressBar', 'TextView',
    'ViewFlipper', 'ListView', 'GridView', 'StackView', 'AdapterViewFlipper', 'TextClock',
    'merge', 'include',
]);

const files = fs.readdirSync(dir).filter(name => /^(ai_widget|vaulto_widget|widget).*\.xml$/.test(name));

test('widget layouts exist', () => {
    assert.ok(files.length > 5, files.join(', '));
});

for (const name of files) {
    test(`${name} uses only views RemoteViews can inflate`, () => {
        const xml = fs.readFileSync(path.join(dir, name), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
        const tags = [...xml.matchAll(/<([A-Za-z_][\w.]*)[\s/>]/g)].map(m => m[1]).filter(tag => tag !== 'xml');
        const bad = tags.filter(tag => !ALLOWED.has(tag));
        assert.deepEqual(bad, [], `${name}: ${bad.join(', ')}`);
    });
}
