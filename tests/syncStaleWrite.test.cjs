// Host integration tests, NOT Android/UI tests. The production SyncService and
// DatabaseService run against real SQLite; only the server and native modules
// are stubs. Each test edits a note while the sync request is in flight (the
// person typing, a transcript arriving) and checks that the edit survives the
// write-back of that pass and goes up with the next one.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { randomBytes } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const USER = 'alice';

function app() {
    const cache = new Map();
    const secrets = new Map();
    const values = new Map();
    const database = new DatabaseSync(':memory:');
    const sqlite = {
        runAsync: async (sql, params = []) => database.prepare(sql).run(...params),
        getAllAsync: async (sql, params = []) => database.prepare(sql).all(...params),
        getFirstAsync: async (sql, params = []) => database.prepare(sql).get(...params) ?? null,
        withTransactionAsync: async (fn) => fn(),
    };
    const storage = {
        getDeviceKey: async () => secrets.get('device') ?? null,
        setDeviceKey: async (key) => { secrets.set('device', key); },
        getEncryptionMigrationState: async () => null,
        clearEncryptionMigrationState: async () => {},
        getKeyEpoch: async () => 0,
        setKeyEpoch: async () => {},
        getVaultGeneration: async () => 0,
        setVaultGeneration: async () => {},
        getEncryptionTransitionToken: async () => null,
    };
    const server = { requests: [], respond: async () => ({}) };
    const overrides = {
        'react-native': {
            Platform: { OS: 'android' },
            NativeModules: {},
            PermissionsAndroid: {},
            AppState: { addEventListener: () => ({ remove() {} }) },
        },
        '@react-native-community/netinfo': { addEventListener: () => () => {} },
        'expo-crypto': {
            getRandomBytesAsync: async (n) => new Uint8Array(randomBytes(n)),
            CryptoDigestAlgorithm: { SHA256: 'SHA256' },
            digestStringAsync: async () => '0'.repeat(64),
        },
        'expo-sqlite': { openDatabaseAsync: async () => sqlite },
        'expo-file-system/legacy': {},
        '@react-native-async-storage/async-storage': {
            getItem: async (key) => values.get(key) ?? null,
            setItem: async (key, value) => { values.set(key, value); },
            removeItem: async (key) => { values.delete(key); },
            getAllKeys: async () => [...values.keys()],
            multiRemove: async (keys) => { keys.forEach((k) => values.delete(k)); },
        },
        [path.join(root, 'src/utils/storage.ts')]: {
            storage,
            hasPendingDecryptSync: async () => false,
            clearPendingDecryptSync: async () => {},
        },
        [path.join(root, 'src/services/AudioService.ts')]: { AudioService: { deleteAudioFile: async () => {} } },
        [path.join(root, 'src/api/notes.ts')]: {
            notesApi: {
                sync: async (request) => {
                    server.requests.push(request);
                    return server.respond(request);
                },
            },
        },
        [path.join(root, 'src/api/audio.ts')]: { audioApi: {} },
    };
    function load(file) {
        const resolved = path.resolve(root, file);
        if (overrides[resolved]) return overrides[resolved];
        if (cache.has(resolved)) return cache.get(resolved).exports;
        const module = { exports: {} };
        cache.set(resolved, module);
        const localRequire = createRequire(resolved);
        const requireApp = (request) => {
            if (overrides[request]) return overrides[request];
            if (request.startsWith('.')) {
                const base = path.resolve(path.dirname(resolved), request);
                if (overrides[base + '.ts']) return overrides[base + '.ts'];
                for (const suffix of ['.ts', '.tsx']) {
                    if (fs.existsSync(base + suffix)) return load(base + suffix);
                }
            }
            return localRequire(request);
        };
        const source = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
            fileName: resolved,
            compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
        }).outputText;
        vm.runInThisContext(`(function(require, module, exports) { ${source}\n})`, { filename: resolved })(requireApp, module, module.exports);
        return module.exports;
    }
    const db = load('src/services/DatabaseService.ts');
    const { syncService } = load('src/services/SyncService.ts');
    // Signed in, sync on; set directly so no bootstrap sync races the test.
    Object.assign(syncService, { currentUserId: USER, isAuthenticated: true, syncEnabled: true, lastSyncSeq: 10 });
    const note = async (id) => (await db.getNotesLocal(USER)).find((n) => n.id === id);
    // What the editor does: read the stored note, write it back changed.
    const editLocally = async (id, content) => {
        const current = await note(id);
        await db.saveNoteLocal(USER, {
            ...current,
            content,
            encrypted_content: undefined,
            updated_at: new Date(Date.now() + 1000).toISOString(),
            synced: 0,
            dirty: true,
        });
    };
    const close = async () => {
        syncService.syncEnabled = false;
        clearTimeout(syncService.syncTimeout);
        // Let the audio pass that follows every sync finish on the open database.
        await new Promise((resolve) => setTimeout(resolve, 50));
        database.close();
    };
    return { db, syncService, server, values, storage, note, editLocally, close };
}

const response = (extra) => ({
    updated: [],
    server_changes: [],
    conflicts: [],
    improvement_updates: [],
    improvement_changes: [],
    improvement_conflicts: [],
    next_cursor: 20,
    enc_mode: 'off',
    key_epoch: 0,
    vault_generation: 0,
    ...extra,
});

const serverNote = (id, version, content, extra = {}) => ({
    id,
    version,
    content_ciphertext: content,
    title: '',
    deleted: false,
    updated_at: '2026-12-18T20:00:00.000Z',
    server_seq: 15,
    ...extra,
});

test('a push ack does not put back the copy the pass sent over a newer local edit', async () => {
    const a = app();
    try {
        await a.db.saveNoteLocal(USER, { id: 'n1', title: '', content: 'Audio note', version: 1, updated_at: '2026-12-18T19:00:00.000Z', synced: 0, dirty: true });
        a.server.respond = async (request) => {
            assert.equal(request.changes[0].content_ciphertext, 'Audio note');
            // The transcript lands while the server is answering.
            await a.editLocally('n1', 'Audio note\nAnd what the person said');
            return response({ updated: [serverNote('n1', 2, 'Audio note')] });
        };
        await a.syncService.syncNow('auto');

        const stored = await a.note('n1');
        assert.equal(stored.content, 'Audio note\nAnd what the person said');
        assert.equal(stored.dirty, true, 'the newer edit must stay queued for upload');
        assert.equal(stored.version, 2, 'the accepted push is the base of the next one');

        a.server.respond = async () => response({ updated: [serverNote('n1', 3, 'Audio note\nAnd what the person said')] });
        await a.syncService.syncNow('auto');
        const pushed = a.server.requests[1].changes.find((c) => c.id === 'n1');
        assert.equal(pushed.content_ciphertext, 'Audio note\nAnd what the person said');
        assert.equal(pushed.base_version, 2);
        const final = await a.note('n1');
        assert.equal(final.dirty, false);
        assert.equal(final.content, 'Audio note\nAnd what the person said');
    } finally { await a.close(); }
});

test('an accepted push with no edit in between is still marked synced', async () => {
    const a = app();
    try {
        await a.db.saveNoteLocal(USER, { id: 'n1', title: '', content: 'Typed', version: 4, updated_at: '2026-12-18T19:00:00.000Z', synced: 0, dirty: true });
        a.server.respond = async () => response({ updated: [serverNote('n1', 5, 'Typed')] });
        await a.syncService.syncNow('auto');
        const stored = await a.note('n1');
        assert.equal(stored.dirty, false);
        assert.equal(stored.version, 5);
        assert.equal(stored.content, 'Typed');
        assert.equal(a.values.get(`vaulto_last_sync_seq_${USER}`), '20');
    } finally { await a.close(); }
});

test('a version conflict rebase keeps an edit made during the pass', async () => {
    const a = app();
    try {
        await a.db.saveNoteLocal(USER, { id: 'n1', title: '', content: 'Offline edit', version: 1, updated_at: '2026-12-18T19:00:00.000Z', synced: 0, dirty: true });
        a.server.respond = async () => {
            await a.editLocally('n1', 'Offline edit, then more typing');
            return response({
                updated: [serverNote('n1', 7, 'Re-encrypted elsewhere')],
                conflicts: [{ id: 'n1', error: 'version_conflict', server_version: 7, server_updated_at: '2026-12-18T20:00:00.000Z' }],
            });
        };
        await a.syncService.syncNow('auto');
        const stored = await a.note('n1');
        assert.equal(stored.content, 'Offline edit, then more typing');
        assert.equal(stored.dirty, true);
        assert.equal(stored.version, 7);
        assert.ok(stored.updated_at > '2026-12-18T20:00:00.000Z', 'the retry must pass the server replay guard');
    } finally { await a.close(); }
});

test('a server change does not replace a local edit made during the pass, and is pulled again', async () => {
    const a = app();
    try {
        await a.db.saveNoteLocal(USER, { id: 'n1', title: '', content: 'Synced text', version: 1, updated_at: '2026-12-18T19:00:00.000Z', synced: 1, dirty: false });
        a.server.respond = async (request) => {
            assert.equal(request.changes.length, 0);
            await a.editLocally('n1', 'Synced text and a new line');
            return response({ server_changes: [serverNote('n1', 2, 'Changed on the laptop', { server_seq: 15 })] });
        };
        await a.syncService.syncNow('auto');
        const stored = await a.note('n1');
        assert.equal(stored.content, 'Synced text and a new line');
        assert.equal(stored.dirty, true);
        assert.equal(a.values.get(`vaulto_last_sync_seq_${USER}`), '14', 'the cursor stays before the change it did not apply');
    } finally { await a.close(); }
});

test('a server change for a note nobody touched is applied as before', async () => {
    const a = app();
    try {
        await a.db.saveNoteLocal(USER, { id: 'n1', title: '', content: 'Synced text', version: 1, updated_at: '2026-12-18T19:00:00.000Z', synced: 1, dirty: false });
        a.server.respond = async () => response({ server_changes: [serverNote('n1', 2, 'Changed on the laptop')] });
        await a.syncService.syncNow('auto');
        const stored = await a.note('n1');
        assert.equal(stored.content, 'Changed on the laptop');
        assert.equal(stored.dirty, false);
        assert.equal(stored.version, 2);
        assert.equal(a.values.get(`vaulto_last_sync_seq_${USER}`), '20');
    } finally { await a.close(); }
});

test('two sync calls in the same tick run one pass; a call during the pass gets one follow-up', async () => {
    const a = app();
    try {
        await a.db.saveNoteLocal(USER, { id: 'n1', title: '', content: 'Typed', version: 1, updated_at: '2026-12-18T19:00:00.000Z', synced: 0, dirty: true });
        a.server.respond = async () => response({ updated: [serverNote('n1', 2, 'Typed')] });
        await Promise.all([
            a.syncService.syncNow('auto'),
            a.syncService.syncNow('resume'),
            a.syncService.syncNow('auto'),
        ]);
        assert.equal(a.server.requests.length, 1, 'only one pass may read and write the notes at a time');
        assert.equal(a.syncService.syncTimeout, null, 'calls made before the pass read the notes are covered by it');
        assert.equal(a.syncService.isSyncing, false);

        a.server.respond = async () => {
            // Asked for while the request is in flight, twice.
            await a.syncService.syncNow('auto');
            await a.syncService.syncNow('manual');
            return response({});
        };
        await a.syncService.syncNow('auto');
        assert.equal(a.server.requests.length, 2);
        assert.ok(a.syncService.syncTimeout, 'one more pass is scheduled for them');
    } finally { await a.close(); }
});

test('a sync skipped for a pending encryption migration releases the lock', async () => {
    const a = app();
    try {
        a.storage.getEncryptionMigrationState = async () => 'local';
        await a.syncService.syncNow('auto');
        assert.equal(a.syncService.isSyncing, false);
        assert.equal(a.server.requests.length, 0);
    } finally { await a.close(); }
});

test('saveNoteLocal with an expected stamp does not overwrite a row edited since', async () => {
    const a = app();
    try {
        await a.db.saveNoteLocal(USER, { id: 'n1', title: '', content: 'Old', version: 1, updated_at: '2026-12-18T19:00:00.000Z', synced: 1 });
        await a.editLocally('n1', 'Newer local text');
        const stored = await a.db.saveNoteLocal(USER, { id: 'n1', title: '', content: 'Server copy', version: 2, updated_at: '2026-12-18T20:00:00.000Z', synced: 1 }, { expectedUpdatedAt: '2026-12-18T19:00:00.000Z' });
        assert.equal(stored, false);
        assert.equal((await a.note('n1')).content, 'Newer local text');
        const current = (await a.note('n1')).updated_at;
        assert.equal(await a.db.saveNoteLocal(USER, { id: 'n1', title: '', content: 'Server copy', version: 2, updated_at: '2026-12-18T20:00:00.000Z', synced: 1 }, { expectedUpdatedAt: current }), true);
        assert.equal((await a.note('n1')).content, 'Server copy');
        assert.equal(await a.db.saveNoteLocal(USER, { id: 'n2', title: '', content: 'New', updated_at: '2026-12-18T20:00:00.000Z' }, { expectedUpdatedAt: 'x' }), true, 'a missing row is inserted');
    } finally { await a.close(); }
});
