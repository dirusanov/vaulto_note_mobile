/**
 * Task reminders are local notifications; the phone fires them with no server.
 * Each one is remembered here with the note and the task it belongs to, so a
 * reminder goes away together with its task: when the note is deleted, when the
 * task's checkbox is ticked, or when the task is removed from the note's
 * checklist. Pure (no React Native), so tests can load it.
 */
import { checklistTitlesFromMarkdown, isTaskInNote } from './taskExtraction';

export interface TaskReminderEntry {
    /** The scheduled notification's identifier. */
    id: string;
    /** Whose notes this reminder belongs to (a phone may switch accounts). */
    userId: string;
    noteId: string;
    /** The task's own title, even when the notification hides it. */
    title: string;
    /** ISO time the notification fires. */
    at: string;
    /** The task has been seen as a checklist item of the note. */
    seenInNote?: boolean;
}

/** What the reminder's note looks like now. */
export type ReminderNoteState =
    | { kind: 'deleted' }
    /** Not readable on this phone (locked, not yet decrypted): nothing can be judged. */
    | { kind: 'unknown' }
    /** Every text of the note (all versions), as Markdown. */
    | { kind: 'readable'; texts: string[] };

export interface ReconcileResult {
    /** Notifications to cancel. */
    cancel: string[];
    /** The registry after reconciling. */
    entries: TaskReminderEntry[];
    changed: boolean;
}

/** Fired a minute ago or earlier: the system already showed it. */
const EXPIRED_GRACE_MS = 60_000;

/** Checklist lines that are this task, with their ticked state. */
export const taskChecklistStates = (title: string, markdown: string): boolean[] => {
    const states: boolean[] = [];
    for (const line of (markdown || '').split('\n')) {
        const match = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+/);
        if (!match) continue;
        if (isTaskInNote({ title }, checklistTitlesFromMarkdown(line))) {
            states.push(match[1] !== ' ');
        }
    }
    return states;
};

/** Same note and the same task: a second reminder replaces the first. */
export const isSameTask = (entry: TaskReminderEntry, noteId: string, title: string): boolean =>
    entry.noteId === noteId && entry.title.trim().toLowerCase() === title.trim().toLowerCase();

export const reconcileTaskReminders = (
    entries: TaskReminderEntry[],
    userId: string,
    noteState: (noteId: string) => ReminderNoteState,
    now: number = Date.now(),
): ReconcileResult => {
    const cancel: string[] = [];
    const kept: TaskReminderEntry[] = [];
    let changed = false;
    for (const entry of entries) {
        const at = new Date(entry.at).getTime();
        if (!Number.isFinite(at) || at < now - EXPIRED_GRACE_MS) {
            changed = true;
            continue;
        }
        if (entry.userId !== userId) {
            kept.push(entry);
            continue;
        }
        const state = noteState(entry.noteId);
        if (state.kind === 'deleted') {
            cancel.push(entry.id);
            changed = true;
            continue;
        }
        if (state.kind === 'unknown') {
            kept.push(entry);
            continue;
        }
        const states = state.texts.flatMap((text) => taskChecklistStates(entry.title, text));
        if (states.length > 0) {
            if (states.every(Boolean)) {
                // Ticked off: done, nothing to remind about.
                cancel.push(entry.id);
                changed = true;
                continue;
            }
            if (!entry.seenInNote) changed = true;
            kept.push(entry.seenInNote ? entry : { ...entry, seenInNote: true });
            continue;
        }
        if (entry.seenInNote) {
            // It was in the checklist and the user removed it.
            cancel.push(entry.id);
            changed = true;
            continue;
        }
        // Reminded straight from "Find tasks" without adding it to the note:
        // only deleting the note ends it.
        kept.push(entry);
    }
    return { cancel, entries: kept, changed };
};
