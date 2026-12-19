/**
 * Keeps home-screen widgets in step with the app: the words they show follow
 * the app's language, and widgets with note blocks get a fresh snapshot after
 * notes change and when the app goes to the background. Runs only while the
 * app is open and unlocked: with end-to-end encryption that is the only time
 * note text can be read, and the widget says when it was last updated.
 */
import { useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import i18n from 'i18next';
import type { Note } from '../api/notes';
import { storage } from '../utils/storage';
import { richContentToPlainText, richContentToTaskAwarePlainText } from '../utils/richContent';
import { stripStoredTitleMarkdown } from '../utils/markdownUtils';
import { getWidgetSnapshot, homeScreenWidgetsAvailable, listWidgets, pushWidgetStrings, setWidgetSnapshot, takeWidgetTicks } from './widgetBridge';
import { checkChecklistItemByText } from '../utils/checklistVoiceCommand';
import { buildWidgetSnapshot, isMeetingText, mergeWhileLocked, snapshotsAllowed, type SnapshotNote, type SnapshotReminder } from './widgetSnapshot';
import { usesNoteData } from './widgetSchema';
import { refreshWidgetData } from './widgetDataService';
import { syncService } from '../services/SyncService';

const DATA_POLL_MS = 15 * 60 * 1000;

// Same key as services/notifications.ts (task reminders registry), read-only here.
const TASK_REMINDERS_KEY = 'vaulto_task_reminders';
const DEBOUNCE_MS = 2500;

const time = (value?: string | null) => {
    const parsed = value ? Date.parse(value) : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
};

export const toSnapshotNote = (note: Note): SnapshotNote => {
    const active = note.improvements?.find(item => item.is_active);
    const shown = active?.content || note.content || '';
    const title = stripStoredTitleMarkdown(note.title || '').trim();
    const minutes = [...(note.improvements ?? [])].reverse().find(item => item.option_id === 'meeting' && !item.deleted && item.content);
    const plainText = active
        ? `${title}\n${richContentToPlainText(shown)}\n${richContentToPlainText(note.content || '')}`
        : `${title}\n${richContentToPlainText(shown)}`;
    return {
        id: note.id,
        title,
        plain: plainText,
        taskText: richContentToTaskAwarePlainText(shown),
        createdAt: time(note.created_at),
        updatedAt: time(note.content_updated_at) || time(note.updated_at),
        pinned: !!note.is_pinned,
        audioSeconds: Number(note.audio_duration) || 0,
        protected: !!note.is_protected,
        hidden: note.privacy === 'hidden',
        localOnly: note.storage_scope === 'local_only',
        // "[Encrypted]": a note that could not be decrypted (yet) - its text is unknown, not empty.
        locked: !!note.locked || note.content === '[Encrypted]',
        deleted: !!note.deleted || !!note.pending_delete,
        meeting: !!minutes || isMeetingText(plainText),
        ...(minutes && minutes !== active ? { meetingTaskText: richContentToTaskAwarePlainText(minutes.content || '') } : {}),
    };
};

const readReminders = async (userId: string | null): Promise<SnapshotReminder[]> => {
    try {
        const parsed = JSON.parse((await AsyncStorage.getItem(TASK_REMINDERS_KEY)) || '[]');
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter(entry => entry && typeof entry.noteId === 'string' && (!userId || entry.userId === userId))
            .map(entry => ({ noteId: entry.noteId, title: String(entry.title ?? ''), at: time(entry.at) }))
            .filter(entry => entry.at > 0);
    } catch {
        return [];
    }
};

let running: Promise<void> = Promise.resolve();
/** The end-to-end key's state (EncryptionContext), set by useHomeWidgets. */
let encryptionStatus: string | null = null;

/**
 * Whether the notes list may still be missing notes: some could not be
 * decrypted (useNotes leaves locked notes out of the list and only counts
 * them), or the first read and sync after start are not finished. Set by
 * useHomeWidgets. While true, no block that showed something is made empty.
 */
let listUncertain = true;

/** Writes the snapshot of every saved widget that shows note data. */
export const refreshWidgetSnapshots = (notes: Note[], userId: string | null): Promise<void> => {
    running = running.then(async () => {
        if (!homeScreenWidgetsAvailable() || !snapshotsAllowed(encryptionStatus)) return;
        const widgets = (await listWidgets()).filter(widget => usesNoteData(widget.schema));
        if (!widgets.length) return;
        const appLocked = userId ? await storage.getBiometricsEnabled(userId) : false;
        const reminders = await readReminders(userId);
        const prepared = notes.map(toSnapshotNote);
        const now = Date.now();
        for (const widget of widgets) {
            const fresh = buildWidgetSnapshot(widget.schema, prepared, reminders, { now, appLocked });
            const snapshot = mergeWhileLocked(await getWidgetSnapshot(widget.id), fresh, prepared, listUncertain);
            if (snapshot || !fresh) await setWidgetSnapshot(widget.id, snapshot).catch(() => undefined);
        }
    }).catch(() => undefined);
    return running;
};

export type TickWriters = {
    updateNoteWith: (id: string, build: (latest: Note) => Partial<Note> | null) => Promise<Note | null>;
    updateImprovement: (noteId: string, improvementId: string, updates: { content?: string }) => Promise<unknown>;
};

/**
 * Tasks ticked on the home screen go into their notes: the shown version
 * first (meeting minutes are a version), then the others, then the original.
 * A note that is gone or locked keeps its task open.
 */
export const applyWidgetTicks = async (notes: Note[], writers: TickWriters): Promise<number> => {
    const ticks = await takeWidgetTicks();
    let applied = 0;
    for (const tick of ticks) {
        const note = notes.find(item => item.id === tick.n);
        if (!note || note.locked || note.deleted) continue;
        try {
            const versions = [...(note.improvements ?? [])]
                .filter(item => !item.deleted && item.content)
                .sort((a, b) => Number(!!b.is_active) - Number(!!a.is_active));
            let done = false;
            for (const version of versions) {
                const next = checkChecklistItemByText(version.content || '', tick.t);
                if (next) {
                    await writers.updateImprovement(note.id, version.id, { content: next });
                    done = true;
                    break;
                }
            }
            if (!done) {
                const saved = await writers.updateNoteWith(note.id, latest => {
                    const next = checkChecklistItemByText(latest.content || '', tick.t);
                    return next ? { content: next } : null;
                });
                done = !!saved;
            }
            if (done) applied++;
        } catch {
            // The tick is shown on the widget until the next snapshot; the task stays open in the note.
        }
    }
    return applied;
};

export type NotesListState = {
    /** Notes that could not be decrypted and are left out of `notes` (useNotes lockedCount). */
    lockedCount: number;
    /** The first read and sync after start (or sign-in) are done. */
    initialSyncComplete: boolean;
};

export function useHomeWidgets(
    notes: Note[], hydrated: boolean, userId: string | null, writers?: TickWriters, encryption?: string,
    listState: NotesListState = { lockedCount: 0, initialSyncComplete: true },
) {
    encryptionStatus = encryption ?? null;
    // Before the key is restored every note is locked and left out of `notes`; after it, the
    // list is re-read (slowly while the first sync writes): until both are done an empty
    // block means "not read yet", not "no notes" (seen as "Nothing planned" for ~10 s).
    listUncertain = listState.lockedCount > 0 || !listState.initialSyncComplete;
    useEffect(() => {
        if (!homeScreenWidgetsAvailable()) return;
        void pushWidgetStrings();
        const onLanguage = () => { void pushWidgetStrings(); };
        i18n.on('languageChanged', onLanguage);
        return () => i18n.off('languageChanged', onLanguage);
    }, []);

    const latest = useRef({ notes, userId, writers });
    latest.current = { notes, userId, writers };

    // Ticks from the home screen: written into notes at start and on every return to the app.
    const applyTicks = () => {
        const { writers: w } = latest.current;
        if (!w) return;
        // A tick changes its note, and the changed note refreshes the snapshot (fingerprint below).
        void applyWidgetTicks(latest.current.notes, w);
    };
    useEffect(() => {
        // Ticks need the notes' text: only once the key is loaded.
        if (hydrated && userId && snapshotsAllowed(encryption) && homeScreenWidgetsAvailable()) applyTicks();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hydrated, userId, encryption]);

    // A cheap fingerprint: the list changes size, a note is edited, a note locks or
    // unlocks, or its text is decrypted after start (same dates, longer text).
    let newest = 0;
    let locked = 0;
    let textLength = 0;
    for (const note of notes) {
        newest = Math.max(newest, time(note.updated_at), time(note.content_updated_at));
        if (note.locked) locked++;
        textLength += (note.content?.length ?? 0) + (note.title?.length ?? 0);
    }
    const fingerprint = `${userId}:${notes.length}:${newest}:${locked}:${textLength}:${encryption}:${listState.lockedCount}:${listState.initialSyncComplete}`;

    useEffect(() => {
        if (!hydrated || !homeScreenWidgetsAvailable()) return;
        const timer = setTimeout(() => {
            void refreshWidgetSnapshots(latest.current.notes, latest.current.userId);
        }, DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [fingerprint, hydrated]);

    useEffect(() => {
        if (!homeScreenWidgetsAvailable()) return;
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'background' && hydrated) {
                void refreshWidgetSnapshots(latest.current.notes, latest.current.userId);
            }
            // Back in the app: ticks go into notes; rates, weather and news that are due are asked for.
            if (state === 'active') {
                if (hydrated && snapshotsAllowed(encryptionStatus)) applyTicks();
                void refreshWidgetData();
            }
        });
        return () => subscription.remove();
    }, [hydrated]);

    // A finished sync re-reads the notes (useNotes); write the snapshot after that read even
    // when the app is already in the background (no render may follow there to change the
    // fingerprint). Twice: the re-read can take a few seconds while the database is busy.
    useEffect(() => {
        if (!homeScreenWidgetsAvailable()) return;
        const timers: ReturnType<typeof setTimeout>[] = [];
        const unsubscribe = syncService.subscribe(() => {
            if (!hydrated) return;
            for (const delay of [DEBOUNCE_MS * 2, DEBOUNCE_MS * 6]) {
                timers.push(setTimeout(() => {
                    void refreshWidgetSnapshots(latest.current.notes, latest.current.userId);
                }, delay));
            }
        });
        return () => {
            unsubscribe();
            timers.forEach(clearTimeout);
        };
    }, [hydrated]);

    // Rates, weather, news: at start and every 15 minutes while the app stays open
    // (each block waits at least as long as the server asks, 15 minutes or more).
    useEffect(() => {
        if (!homeScreenWidgetsAvailable() || !userId) return;
        void refreshWidgetData();
        const timer = setInterval(() => { void refreshWidgetData(); }, DATA_POLL_MS);
        return () => clearInterval(timer);
    }, [userId]);
}
