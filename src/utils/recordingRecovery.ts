/**
 * Recovery of recordings cut off by the app being killed (by the system, a
 * crash or a swipe from recents) while the microphone was on.
 *
 * The recorder writes into the cache (`cache/Audio/`); a file is only playable
 * once the recorder is stopped (the m4a index is written last). A plain note
 * killed mid-recording is therefore lost, but a meeting is recorded in parts of
 * a few minutes and every finished part is a complete file. Leftovers that were
 * never stored in a note are offered back to the user instead of being swept
 * away unseen. Pure, so tests can load it.
 */

/** Leftovers the user has decided about (or that a note already holds) go after a day. */
export const RAW_AUDIO_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Leftovers nobody decided about are offered, and kept, this long. */
export const RECOVERY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A file written to this recently may still be in use: not offered yet. */
export const RECOVERY_SETTLE_MS = 2 * 60 * 1000;

const RECORDER_OUTPUT = /\.(m4a|aac|mp4|3gp|wav|caf)$/i;

export type RecordingMode = 'note' | 'meeting';

/** One recording as it was started: a meeting has several parts, in order. */
export type RecordingSession = {
    id: string;
    startedAt: number;
    mode: RecordingMode;
    /** File names in `cache/Audio/`. */
    files: string[];
};

export type RecoveryState = {
    /** Recordings whose parts are not stored in a note yet. */
    sessions: RecordingSession[];
    /** File name -> when it was stored in a note, discarded or decided about. */
    handled: Record<string, number>;
};

export type RawAudioFile = { name: string; modifiedMs: number };

export type RecoveryGroup = {
    /** File names, in recording order. */
    files: string[];
    meeting: boolean;
    startedAt: number;
};

export const emptyRecoveryState = (): RecoveryState => ({ sessions: [], handled: {} });

export const fileNameOf = (uri: string): string => {
    const clean = uri.split('?')[0];
    return clean.slice(clean.lastIndexOf('/') + 1);
};

/** An audio file in the recorder's own folder (`cache/Audio/`). */
export const isRecorderOutputName = (name: string): boolean => RECORDER_OUTPUT.test(name);

/** Reads the stored state, tolerating anything malformed. */
export const parseRecoveryState = (raw: string | null | undefined): RecoveryState => {
    if (!raw) return emptyRecoveryState();
    try {
        const value = JSON.parse(raw);
        const sessions = Array.isArray(value?.sessions)
            ? value.sessions.filter((s: any) => s && typeof s.id === 'string' && Array.isArray(s.files))
                .map((s: any): RecordingSession => ({
                    id: s.id,
                    startedAt: Number(s.startedAt) || 0,
                    mode: s.mode === 'meeting' ? 'meeting' : 'note',
                    files: s.files.filter((f: unknown) => typeof f === 'string'),
                }))
            : [];
        const handled: Record<string, number> = {};
        if (value?.handled && typeof value.handled === 'object') {
            for (const [name, at] of Object.entries(value.handled)) {
                if (typeof at === 'number' && Number.isFinite(at)) handled[name] = at;
            }
        }
        return { sessions, handled };
    } catch {
        return emptyRecoveryState();
    }
};

/** A new part of a recording started (the first part starts the session). */
export const withSessionFile = (
    state: RecoveryState,
    session: { id: string; startedAt: number; mode: RecordingMode },
    name: string,
): RecoveryState => {
    const existing = state.sessions.find((s) => s.id === session.id);
    const sessions = existing
        ? state.sessions.map((s) => (s.id === session.id && !s.files.includes(name) ? { ...s, files: [...s.files, name] } : s))
        : [...state.sessions, { ...session, files: [name] }];
    return { ...state, sessions };
};

/** The files are in a note now, or the user discarded or decided about them. */
export const withHandled = (state: RecoveryState, names: string[], now: number): RecoveryState => {
    if (!names.length) return state;
    const set = new Set(names);
    const handled = { ...state.handled };
    for (const name of names) handled[name] = now;
    const sessions = state.sessions
        .map((s) => (s.files.some((f) => set.has(f)) ? { ...s, files: s.files.filter((f) => !set.has(f)) } : s))
        .filter((s) => s.files.length > 0);
    return { sessions, handled };
};

/** Forgets files that are gone and sessions too old to be offered. */
export const pruneRecoveryState = (state: RecoveryState, existing: Set<string>, now: number): RecoveryState => {
    const handled: Record<string, number> = {};
    for (const [name, at] of Object.entries(state.handled)) {
        if (existing.has(name)) handled[name] = at;
    }
    const sessions = state.sessions
        .filter((s) => now - s.startedAt <= RECOVERY_MAX_AGE_MS + RAW_AUDIO_MAX_AGE_MS)
        .map((s) => ({ ...s, files: s.files.filter((f) => existing.has(f)) }))
        .filter((s) => s.files.length > 0);
    return { sessions, handled };
};

/**
 * Whether the daily sweep removes a recorder file: one that nobody decided
 * about is kept for the user to see (up to RECOVERY_MAX_AGE_MS).
 */
export const shouldSweepRecorderOutput = (file: RawAudioFile, handled: boolean, now: number): boolean => {
    if (!file.modifiedMs) return false;
    const age = now - file.modifiedMs;
    return age > (handled ? RAW_AUDIO_MAX_AGE_MS : RECOVERY_MAX_AGE_MS);
};

/**
 * Leftovers to offer back: recorder files of earlier runs that no note holds
 * and nobody decided about. Parts of one recording stay together, in order;
 * files without a known recording (older app versions) are offered one by one.
 * `active`: files recorded since this run started (never offered).
 */
export const findRecoveryGroups = (
    files: RawAudioFile[],
    state: RecoveryState,
    now: number,
    active: Set<string> = new Set(),
): RecoveryGroup[] => {
    const eligible = new Map<string, RawAudioFile>();
    for (const file of files) {
        if (!isRecorderOutputName(file.name) || active.has(file.name) || state.handled[file.name] !== undefined) continue;
        if (!file.modifiedMs) continue;
        const age = now - file.modifiedMs;
        if (age < RECOVERY_SETTLE_MS || age > RECOVERY_MAX_AGE_MS) continue;
        eligible.set(file.name, file);
    }
    const groups: RecoveryGroup[] = [];
    const used = new Set<string>();
    for (const session of [...state.sessions].sort((a, b) => a.startedAt - b.startedAt)) {
        // A session with a part still being written (active) is the current one.
        if (session.files.some((f) => active.has(f))) {
            session.files.forEach((f) => used.add(f));
            continue;
        }
        const names = session.files.filter((f) => eligible.has(f) && !used.has(f));
        if (!names.length) continue;
        names.forEach((f) => used.add(f));
        groups.push({ files: names, meeting: session.mode === 'meeting', startedAt: session.startedAt });
    }
    for (const file of eligible.values()) {
        if (used.has(file.name)) continue;
        groups.push({ files: [file.name], meeting: false, startedAt: file.modifiedMs });
    }
    return groups.sort((a, b) => a.startedAt - b.startedAt);
};

/**
 * What can be saved from a group: the parts that play (a part cut off by the
 * kill has no index and reports no length), and their total length.
 */
export const playableParts = (
    files: string[],
    durationsMs: Array<number | null | undefined>,
): { playable: string[]; broken: string[]; seconds: number } => {
    const playable: string[] = [];
    const broken: string[] = [];
    let totalMs = 0;
    files.forEach((name, index) => {
        const ms = durationsMs[index];
        if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
            playable.push(name);
            totalMs += ms;
        } else {
            broken.push(name);
        }
    });
    return { playable, broken, seconds: Math.round(totalMs / 1000) };
};
