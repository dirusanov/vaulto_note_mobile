/**
 * What note blocks of a widget show, computed by the app while it is unlocked
 * and written for the home screen (which cannot read encrypted notes). The
 * snapshot is already-revealed text, so only what the widget asks for goes
 * in, and the privacy rules are applied here:
 *  - protected, hidden and on-this-phone-only notes are left out unless the
 *    person switched them on for this widget; locked or deleted notes never;
 *  - with the app lock (biometrics) on, only numbers are shown unless the
 *    person allowed titles for this widget;
 *  - a widget set to "numbers only" never gets titles.
 * Calendar events are read natively on the phone; the snapshot only says
 * whether their titles may show (same rules).
 * Pure, so the rules are unit-tested.
 */
import { checklistTitlesFromMarkdown, isTaskInNote } from '../utils/taskExtraction';
import { hasTag } from '../utils/tags';
import { LIMITS, NOTE_DATA_BLOCKS, type StatMetric, type WidgetSchema } from './widgetSchema';

export type SnapshotNote = {
    id: string;
    title: string;
    /** Title and text as plain text (tags are read from it). */
    plain: string;
    /** Text with checklist items as "- [ ] item" / "- [x] item". */
    taskText: string;
    createdAt: number;
    updatedAt: number;
    pinned: boolean;
    audioSeconds: number;
    protected: boolean;
    hidden: boolean;
    localOnly: boolean;
    locked: boolean;
    deleted: boolean;
    /** Made with the meeting preset or tagged #meeting / #встреча. */
    meeting?: boolean;
    /** The meeting minutes' text with checklist items, when they are another version than the shown one. */
    meetingTaskText?: string;
};

export type SnapshotReminder = { noteId: string; title: string; at: number };

/**
 * One line. `task`: an open checklist item the widget can tick (note id and
 * item text, applied to the note by the app); `at`: its due time;
 * `sub`: true for a meeting's action item under it.
 */
export type SnapshotRow = { text: string; href: string; task?: { n: string; t: string }; at?: number; allDay?: boolean; overdue?: boolean; sub?: boolean };
export type SnapshotBlock = { rows?: SnapshotRow[]; value?: number; locked?: boolean };
/** `complete`: made from a complete read of the notes (see decideSnapshot). */
export type WidgetSnapshot = { updatedAt: number; complete?: boolean; blocks: Record<string, SnapshotBlock> };

const DAY_MS = 86_400_000;
const MAX_ROW = 80;

const dayStart = (time: number) => {
    const date = new Date(time);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

const shorten = (text: string) => {
    const line = text.replace(/\s+/g, ' ').trim();
    return Array.from(line).length > MAX_ROW ? `${Array.from(line).slice(0, MAX_ROW - 1).join('')}…` : line;
};

const noteRow = (note: SnapshotNote): SnapshotRow => ({
    text: shorten(note.title || note.plain.split('\n').find(line => line.trim()) || '…'),
    href: `vaultonote://note/${encodeURIComponent(note.id)}`,
});

export const visibleNotes = (notes: SnapshotNote[], includeProtected: boolean) =>
    notes.filter(note => !note.deleted && !note.locked
        && (includeProtected || (!note.protected && !note.hidden && !note.localOnly)));

type OpenTask = { note: SnapshotNote; text: string; due?: number; allDay?: boolean };

/** Words that make a tag a meeting tag, in the app's languages. */
export const MEETING_TAGS = ['meeting', 'meetings', 'встреча', 'встречи', 'созвон', 'reunion', 'reunión', 'réunion', 'besprechung', 'reunião', '会议', '会議', 'اجتماع', 'मीटिंग'];

export const isMeetingText = (plain: string) => MEETING_TAGS.some(tag => hasTag(plain, tag));

/**
 * A date written in the item itself: 2026-12-20 [14:30] or 20.12[.2026] [14:30]
 * (how the app writes dates of tasks it found is localized, so reminders are
 * the main source and this is the fallback).
 */
export const dueFromText = (text: string, now: number): { at: number; allDay: boolean } | null => {
    const time = text.match(/(?:^|[\s,])([01]?\d|2[0-3]):([0-5]\d)(?!\d)/);
    const iso = text.match(/(?:^|\D)(\d{4})-(\d{2})-(\d{2})(?!\d)/);
    const dmy = iso ? null : text.match(/(?:^|[^\d.])(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?![\d.])/);
    let year: number; let month: number; let day: number;
    if (iso) {
        [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    } else if (dmy) {
        const current = new Date(now);
        [day, month] = [Number(dmy[1]), Number(dmy[2])];
        year = dmy[3] ? Number(dmy[3]) : current.getFullYear();
    } else {
        return null;
    }
    const date = new Date(year, month - 1, day, time ? Number(time[1]) : 0, time ? Number(time[2]) : 0);
    if (date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return { at: date.getTime(), allDay: !time };
};

const tasksOf = (note: SnapshotNote, taskText: string, reminders: SnapshotReminder[], now: number): OpenTask[] => {
    const tasks: OpenTask[] = [];
    for (const line of taskText.split('\n')) {
        const match = line.match(/^\s*[-*+]\s+\[ \]\s+(.+)$/);
        if (!match) continue;
        const text = match[1].trim();
        if (!text) continue;
        const titles = checklistTitlesFromMarkdown(`- [ ] ${text}`);
        const reminder = reminders.find(item => item.noteId === note.id && isTaskInNote({ title: item.title }, titles));
        const written = reminder ? null : dueFromText(text, now);
        tasks.push({
            note, text,
            ...(reminder ? { due: reminder.at } : written ? { due: written.at, allDay: written.allDay } : {}),
        });
    }
    return tasks;
};

export const openTasks = (notes: SnapshotNote[], reminders: SnapshotReminder[], now: number = Date.now()): OpenTask[] =>
    notes.flatMap(note => tasksOf(note, note.taskText, reminders, now));

const taskRow = (task: OpenTask, now: number): SnapshotRow => ({
    text: shorten(task.text),
    href: `vaultonote://note/${encodeURIComponent(task.note.id)}`,
    task: { n: task.note.id, t: task.text },
    ...(task.due !== undefined ? { at: task.due } : {}),
    ...(task.allDay ? { allDay: true } : {}),
    ...(task.due !== undefined && task.due < (task.allDay ? dayStart(now) : now) ? { overdue: true } : {}),
});

const taskMatchesDue = (task: OpenTask, due: string, now: number) => {
    if (due === 'any') return true;
    if (task.due === undefined) return false;
    const today = dayStart(now);
    if (due === 'today') return task.due >= today && task.due < today + DAY_MS;
    if (due === 'overdue') return task.due < (task.allDay ? today : now);
    // week: overdue and the next 7 days.
    return task.due < today + 7 * DAY_MS;
};

export const statValue = (metric: StatMetric, notes: SnapshotNote[], reminders: SnapshotReminder[], now: number): number => {
    const today = dayStart(now);
    const weekAgo = today - 6 * DAY_MS;
    switch (metric) {
        case 'notes_today':
            return notes.filter(note => note.createdAt >= today).length;
        case 'notes_week':
            return notes.filter(note => note.createdAt >= weekAgo).length;
        case 'voice_minutes_week':
            return Math.round(notes.filter(note => note.createdAt >= weekAgo).reduce((sum, note) => sum + (note.audioSeconds || 0), 0) / 60);
        case 'open_tasks':
            return openTasks(notes, [], now).length;
        case 'tasks_due_today':
            return openTasks(notes, reminders, now).filter(task => taskMatchesDue(task, 'today', now)).length;
        case 'streak_days': {
            const days = new Set(notes.map(note => dayStart(note.createdAt)));
            // A streak still counts in the morning before today's first note.
            let day = days.has(today) ? today : today - DAY_MS;
            let streak = 0;
            while (days.has(day)) {
                streak++;
                day = dayStart(day - DAY_MS / 2);
            }
            return streak;
        }
        default:
            return 0;
    }
};

export const buildWidgetSnapshot = (
    schema: WidgetSchema,
    allNotes: SnapshotNote[],
    reminders: SnapshotReminder[],
    options: { now: number; appLocked: boolean },
): WidgetSnapshot | null => {
    const dataBlocks = schema.blocks.filter(block => NOTE_DATA_BLOCKS.includes(block.type));
    if (!dataBlocks.length) return null;
    const notes = visibleNotes(allNotes, schema.includeProtected === true);
    const titlesAllowed = schema.privacy !== 'counts' && (!options.appLocked || schema.titlesWhenLocked === true);
    const blocks: Record<string, SnapshotBlock> = {};
    for (const block of dataBlocks) {
        if (block.type === 'stat') {
            blocks[block.id] = { value: statValue(block.metric, notes, reminders, options.now) };
            continue;
        }
        if (!titlesAllowed) {
            blocks[block.id] = { locked: true };
            continue;
        }
        if (block.type === 'notes') {
            const rows = notes
                .filter(note => (!block.tag || hasTag(note.plain, block.tag)) && (!block.pinned || note.pinned) && (!block.voice || note.audioSeconds > 0))
                .sort((a, b) => block.voice
                    ? b.createdAt - a.createdAt
                    : Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
                .slice(0, block.limit)
                .map(note => noteRow(note));
            blocks[block.id] = { rows };
        } else if (block.type === 'tasks') {
            const tagged = block.tag ? notes.filter(note => hasTag(note.plain, block.tag!)) : notes;
            const rows = openTasks(tagged, reminders, options.now)
                .filter(task => taskMatchesDue(task, block.due, options.now))
                .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || b.note.updatedAt - a.note.updatedAt)
                .slice(0, block.limit)
                .map(task => taskRow(task, options.now));
            blocks[block.id] = { rows };
        } else if (block.type === 'agenda') {
            // Tasks of the range by time (overdue first, then timed, then all-day);
            // the widget merges the calendar's events into this list natively.
            if (!block.tasks) {
                blocks[block.id] = { rows: [] };
                continue;
            }
            const today = dayStart(options.now);
            const from = block.range === 'tomorrow' ? today + DAY_MS : -Infinity;
            const to = block.range === 'week' ? today + 7 * DAY_MS : block.range === 'tomorrow' ? today + 2 * DAY_MS : today + DAY_MS;
            const rows = openTasks(notes, reminders, options.now)
                .filter(task => task.due !== undefined && task.due >= from && task.due < to)
                .sort((a, b) => a.due! - b.due!)
                .slice(0, LIMITS.listRows)
                .map(task => taskRow(task, options.now));
            blocks[block.id] = { rows };
        } else if (block.type === 'meetings') {
            const meetings = notes.filter(note => note.meeting).sort((a, b) => b.createdAt - a.createdAt).slice(0, block.limit);
            const rows: SnapshotRow[] = [];
            meetings.forEach((note, index) => {
                rows.push(noteRow(note));
                // The open action items of the latest meeting, under it.
                if (index === 0 && block.actions) {
                    tasksOf(note, note.meetingTaskText || note.taskText, reminders, options.now)
                        .slice(0, 3)
                        .forEach(task => rows.push({ ...taskRow(task, options.now), sub: true }));
                }
            });
            blocks[block.id] = { rows };
        } else {
            // Calendar events: read on the phone; titles allowed here.
            blocks[block.id] = {};
        }
    }
    return { updatedAt: options.now, blocks };
};

// ─── when to write ──────────────────────────────────────────────────────────

/**
 * Note text exists only once the end-to-end key is loaded: while encryption
 * is still loading or locked, notes read as locked and empty, and a snapshot
 * made then would wipe the widget ("no meetings") until the key arrives.
 * Accounts without encryption yet ('uninitialized') have plain notes.
 */
export const snapshotsAllowed = (encryptionStatus: string | null | undefined): boolean =>
    encryptionStatus === 'ready' || encryptionStatus === 'uninitialized';

const isEmptyBlock = (block: SnapshotBlock | undefined) =>
    !block || (!block.locked && (block.rows ? block.rows.length === 0 : !block.value));

/**
 * How far a fresh read of the notes can be trusted:
 *  - `complete`: the key is loaded, every note and version was decrypted and
 *    no sync was writing: an empty block really means "nothing";
 *  - `partial`: nothing is changing, but some notes cannot be decrypted (damaged
 *    or foreign ciphertext; this can last): what was read is shown, but a block
 *    that showed something never becomes empty;
 *  - `unsettled`: the key is not loaded, notes are still locked, a sync is
 *    writing or the database could not be read: what the widget shows stays.
 */
export type ReadCertainty = 'complete' | 'partial' | 'unsettled';

export type NotesRead = {
    /** The end-to-end key's state (EncryptionContext). */
    encryptionStatus: string | null;
    /** The notes could not be read at all. */
    failed: boolean;
    /** Rows that could not be decrypted because the key is not loaded. */
    locked: number;
    /** Rows that could not be decrypted otherwise ("[Encrypted]", versions left out). */
    unreadable: number;
    /** A sync was running when the read started or ended. */
    syncing: boolean;
};

export const readCertainty = (read: NotesRead): ReadCertainty => {
    if (read.failed || read.syncing || read.locked > 0 || !snapshotsAllowed(read.encryptionStatus)) return 'unsettled';
    return read.unreadable > 0 ? 'partial' : 'complete';
};

/**
 * The snapshot to write after a read, or null to leave the widget as it is.
 * Only a `complete` read may make a block that showed something empty; an
 * `unsettled` one changes no block that showed something. The written
 * snapshot says whether it is complete: the home screen side
 * (AiWidgetStore.saveSnapshot) applies the same rule to whatever it is given.
 */
export const decideSnapshot = (
    previous: WidgetSnapshot | null,
    next: WidgetSnapshot | null,
    certainty: ReadCertainty,
): WidgetSnapshot | null => {
    if (!next) return null;
    if (certainty === 'complete') return { ...next, complete: true };
    if (!previous) {
        // Nothing shown yet: an unsettled read that found nothing would only say "nothing" too early.
        if (certainty === 'unsettled' && Object.values(next.blocks).every(isEmptyBlock)) return null;
        return { ...next, complete: false };
    }
    const blocks: Record<string, SnapshotBlock> = {};
    let changed = false;
    for (const [id, block] of Object.entries(next.blocks)) {
        const before = previous.blocks[id];
        const keep = !isEmptyBlock(before) && (certainty === 'unsettled' || isEmptyBlock(block));
        blocks[id] = keep ? before! : block;
        if (!keep && JSON.stringify(block) !== JSON.stringify(before)) changed = true;
    }
    if (!changed) return null;
    return { updatedAt: next.updatedAt, complete: false, blocks };
};
