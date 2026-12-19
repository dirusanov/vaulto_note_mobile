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
 * Pure, so the rules are unit-tested.
 */
import { checklistTitlesFromMarkdown, isTaskInNote } from '../utils/taskExtraction';
import { hasTag } from '../utils/tags';
import type { StatMetric, WidgetSchema } from './widgetSchema';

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
};

export type SnapshotReminder = { noteId: string; title: string; at: number };

export type SnapshotRow = { text: string; href: string };
export type SnapshotBlock = { rows?: SnapshotRow[]; value?: number; locked?: boolean };
export type WidgetSnapshot = { updatedAt: number; blocks: Record<string, SnapshotBlock> };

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

export const visibleNotes = (notes: SnapshotNote[], includeProtected: boolean) =>
    notes.filter(note => !note.deleted && !note.locked
        && (includeProtected || (!note.protected && !note.hidden && !note.localOnly)));

type OpenTask = { note: SnapshotNote; text: string; due?: number };

export const openTasks = (notes: SnapshotNote[], reminders: SnapshotReminder[]): OpenTask[] => {
    const tasks: OpenTask[] = [];
    for (const note of notes) {
        for (const line of note.taskText.split('\n')) {
            const match = line.match(/^\s*[-*+]\s+\[ \]\s+(.+)$/);
            if (!match) continue;
            const text = match[1].trim();
            if (!text) continue;
            const titles = checklistTitlesFromMarkdown(`- [ ] ${text}`);
            const reminder = reminders.find(item => item.noteId === note.id && isTaskInNote({ title: item.title }, titles));
            tasks.push({ note, text, ...(reminder ? { due: reminder.at } : {}) });
        }
    }
    return tasks;
};

const taskMatchesDue = (task: OpenTask, due: string, now: number) => {
    if (due === 'any') return true;
    if (task.due === undefined) return false;
    const today = dayStart(now);
    if (due === 'today') return task.due >= today && task.due < today + DAY_MS;
    if (due === 'overdue') return task.due < now;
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
            return openTasks(notes, []).length;
        case 'tasks_due_today':
            return openTasks(notes, reminders).filter(task => taskMatchesDue(task, 'today', now)).length;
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
    const dataBlocks = schema.blocks.filter(block => block.type === 'notes' || block.type === 'tasks' || block.type === 'stat');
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
                .filter(note => (!block.tag || hasTag(note.plain, block.tag)) && (!block.pinned || note.pinned))
                .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
                .slice(0, block.limit)
                .map(note => ({
                    text: shorten(note.title || note.plain.split('\n').find(line => line.trim()) || '…'),
                    href: `vaultonote://note/${encodeURIComponent(note.id)}`,
                }));
            blocks[block.id] = { rows };
        } else {
            const tagged = block.tag ? notes.filter(note => hasTag(note.plain, block.tag!)) : notes;
            const rows = openTasks(tagged, reminders)
                .filter(task => taskMatchesDue(task, block.due, options.now))
                .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || b.note.updatedAt - a.note.updatedAt)
                .slice(0, block.limit)
                .map(task => ({ text: shorten(task.text), href: `vaultonote://note/${encodeURIComponent(task.note.id)}` }));
            blocks[block.id] = { rows };
        }
    }
    return { updatedAt: options.now, blocks };
};
