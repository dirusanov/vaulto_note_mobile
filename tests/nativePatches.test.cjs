// A patch to a module's Android code only reaches the app when Gradle builds that
// module from source. Expo modules ship a prebuilt AAR (local-maven-repo) that
// autolinking prefers unless the package is listed in
// package.json → expo.autolinking.android.buildFromSource. expo-sharing's patch
// was applied for a whole release cycle and never made it into the APK.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const buildFromSource = pkg.expo?.autolinking?.android?.buildFromSource ?? [];
// Entries are regular expressions matched against the whole package name.
const fromSource = (name) => buildFromSource.some((entry) => new RegExp(`^(?:${entry})$`).test(name));

/** patch-package names: "expo-sharing+57.0.18.patch", "@scope+name+1.0.0.patch". */
const packageOf = (file) => {
    const parts = file.replace(/\.patch$/, '').split('+');
    parts.pop(); // version
    return parts.join('/');
};

const packageDir = (name) => {
    try {
        return path.dirname(require.resolve(`${name}/package.json`, { paths: [root] }));
    } catch {
        return null;
    }
};

const patches = fs.readdirSync(path.join(root, 'patches')).filter((f) => f.endsWith('.patch'));

test('every patch to prebuilt Android code is built from source', () => {
    const missing = [];
    for (const file of patches) {
        const name = packageOf(file);
        const diff = fs.readFileSync(path.join(root, 'patches', file), 'utf8');
        const touchesAndroid = diff.includes(`/node_modules/${name}/android/`);
        if (!touchesAndroid) continue;
        const dir = packageDir(name);
        if (!dir) continue; // not installed here; nothing to check
        const prebuilt = fs.existsSync(path.join(dir, 'local-maven-repo'));
        if (prebuilt && !fromSource(name)) missing.push(`${name} (${file})`);
    }
    assert.deepStrictEqual(missing, [], 'add these to expo.autolinking.android.buildFromSource in package.json');
});

test('the patched expo modules are found and listed', () => {
    // Guards the test itself: if node_modules moved, the check above would pass vacuously.
    for (const name of ['expo-audio', 'expo-sharing']) {
        assert.ok(packageDir(name), `${name} is not installed`);
        assert.ok(fromSource(name), `${name} must be built from source`);
    }
});
