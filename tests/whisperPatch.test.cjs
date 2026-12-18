// patches/whisper.rn+0.5.5.patch: what the app relies on in the patched whisper.rn.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const patch = fs.readFileSync(path.join(__dirname, '..', 'patches', 'whisper.rn+0.5.5.patch'), 'utf8');

const fileDiff = (file) => {
    const start = patch.indexOf(`diff --git a/node_modules/whisper.rn/${file} `);
    assert.ok(start >= 0, `${file} is patched`);
    const next = patch.indexOf('\ndiff --git ', start + 1);
    return patch.slice(start, next < 0 ? undefined : next);
};
const added = (diff) => diff.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).map((line) => line.slice(1));
const removed = (diff) => diff.split('\n').filter((line) => line.startsWith('-') && !line.startsWith('---')).map((line) => line.slice(1));

for (const file of ['src/index.ts', 'lib/module/index.js', 'lib/commonjs/index.js']) {
    test(`whisper.rn ${file}: job ids come from a counter, never repeat`, () => {
        const diff = fileDiff(file);
        assert.equal(removed(diff).filter((line) => /const jobId.*Math\.random\(\) \* 10000/.test(line)).length, 3,
            'every random job id (file, data, realtime) is replaced');
        const lines = added(diff);
        assert.equal(lines.filter((line) => /const jobId(: number)? = vaultoNextJobId\(\)/.test(line)).length, 3);
        const from = lines.findIndex((line) => line.startsWith('let vaultoLastJobId'));
        const to = lines.findIndex((line, i) => i > from && /^};?$/.test(line));
        const source = lines.slice(from, to + 1).join('\n').replace('(): number =>', '() =>');
        const next = new Function(`${source}\nreturn vaultoNextJobId;`)();
        const ids = new Set();
        for (let i = 0; i < 20000; i += 1) {
            const id = next();
            assert.ok(Number.isInteger(id) && id > 0 && id <= 1000000000, 'fits a Java int');
            ids.add(id);
        }
        assert.equal(ids.size, 20000);
    });
}

test('whisper.rn whisper.cpp: the encoder graphs get the abort callback, cleared after each compute', () => {
    const lines = added(fileDiff('cpp/whisper.cpp'));
    assert.equal(lines.filter((line) => line.includes('wsp_ggml_graph_compute_helper(sched, gf, n_threads, true, abort_callback, abort_callback_data)')).length, 3,
        'conv, encoder and cross');
    assert.ok(lines.some((line) => line.includes('"wsp_ggml_backend_set_abort_callback"')));
    const set = lines.findIndex((line) => line.includes('set_abort(abort_callback, abort_callback_data);'));
    const clear = lines.findIndex((line) => line.includes('set_abort(nullptr, nullptr);'));
    assert.ok(set >= 0 && clear > set, 'set before the compute, cleared after it');
});
