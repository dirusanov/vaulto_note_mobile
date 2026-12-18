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

/** A reminder for a task with a date but no time rings at 9:00 local time that day. */
export const DEFAULT_REMINDER_HOUR = 9;
/** A date-only task due today, set after 9:00: remind this much later instead. */
const LATE_SAME_DAY_DELAY_MS = 60 * 60_000;
/** ...rounded up to a whole number of these, so it reads as 15:05, not 15:03. */
const LATE_SAME_DAY_ROUND_MS = 5 * 60_000;
/** Reminders closer than this to now count as already passed. */
export const REMINDER_MIN_LEAD_MS = 30_000;

const REMINDER_DATE = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/;
const REMINDER_TIME = /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/;

/**
 * When a task reminder fires, in the phone's local time zone.
 *
 * - "YYYY-MM-DD" + "HH:MM" (24 h, as task extraction stores it): that moment.
 * - Date only (time empty, missing or not "HH:MM"): 9:00 that day. An empty
 *   time used to become 00:00 (`Number('')` is 0), so date-only reminders
 *   rang at midnight.
 * - Date only, due today, and 9:00 has passed: an hour from now (rounded up to
 *   5 minutes) while that is still today — the user asked for a reminder of
 *   something due today, a morning in the past would be refused. Later than
 *   that the result stays 9:00 and the caller reports it as passed.
 *
 * Local Date fields keep DST right: 9:00 is 9:00 on the day clocks change. A
 * time inside the spring-forward gap (02:30 where 02:00 jumps to 03:00)
 * becomes the first moment after it, as the JS Date constructor does.
 * Returns null for a date that is not a real calendar day.
 */
export const reminderDateFor = (date: string, time?: string | null, now: number = Date.now()): Date | null => {
    const dateMatch = (date || '').match(REMINDER_DATE);
    if (!dateMatch) return null;
    const [year, month, day] = [Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3])];
    const dayStart = new Date(year, month - 1, day);
    if (dayStart.getFullYear() !== year || dayStart.getMonth() !== month - 1 || dayStart.getDate() !== day) return null;

    const timeMatch = (time || '').match(REMINDER_TIME);
    if (timeMatch) return new Date(year, month - 1, day, Number(timeMatch[1]), Number(timeMatch[2]), 0, 0);

    const morning = new Date(year, month - 1, day, DEFAULT_REMINDER_HOUR, 0, 0, 0);
    if (morning.getTime() > now + REMINDER_MIN_LEAD_MS) return morning;
    const later = new Date(Math.ceil((now + LATE_SAME_DAY_DELAY_MS) / LATE_SAME_DAY_ROUND_MS) * LATE_SAME_DAY_ROUND_MS);
    const sameDay = later.getFullYear() === year && later.getMonth() === month - 1 && later.getDate() === day;
    return sameDay ? later : morning;
};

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
