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
import { homeScreenWidgetsAvailable, listWidgets, pushWidgetStrings, setWidgetSnapshot } from './widgetBridge';
import { buildWidgetSnapshot, type SnapshotNote, type SnapshotReminder } from './widgetSnapshot';
import { usesNoteData } from './widgetSchema';
import { refreshWidgetData } from './widgetDataService';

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
    return {
        id: note.id,
        title,
        plain: active
            ? `${title}\n${richContentToPlainText(shown)}\n${richContentToPlainText(note.content || '')}`
            : `${title}\n${richContentToPlainText(shown)}`,
        taskText: richContentToTaskAwarePlainText(shown),
        createdAt: time(note.created_at),
        updatedAt: time(note.content_updated_at) || time(note.updated_at),
        pinned: !!note.is_pinned,
        audioSeconds: Number(note.audio_duration) || 0,
        protected: !!note.is_protected,
        hidden: note.privacy === 'hidden',
        localOnly: note.storage_scope === 'local_only',
        locked: !!note.locked,
        deleted: !!note.deleted || !!note.pending_delete,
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

/** Writes the snapshot of every saved widget that shows note data. */
export const refreshWidgetSnapshots = (notes: Note[], userId: string | null): Promise<void> => {
    running = running.then(async () => {
        if (!homeScreenWidgetsAvailable()) return;
        const widgets = (await listWidgets()).filter(widget => usesNoteData(widget.schema));
        if (!widgets.length) return;
        const appLocked = userId ? await storage.getBiometricsEnabled(userId) : false;
        const reminders = await readReminders(userId);
        const prepared = notes.map(toSnapshotNote);
        const now = Date.now();
        for (const widget of widgets) {
            const snapshot = buildWidgetSnapshot(widget.schema, prepared, reminders, { now, appLocked });
            await setWidgetSnapshot(widget.id, snapshot).catch(() => undefined);
        }
    }).catch(() => undefined);
    return running;
};

export function useHomeWidgets(notes: Note[], hydrated: boolean, userId: string | null) {
    useEffect(() => {
        if (!homeScreenWidgetsAvailable()) return;
        void pushWidgetStrings();
        const onLanguage = () => { void pushWidgetStrings(); };
        i18n.on('languageChanged', onLanguage);
        return () => i18n.off('languageChanged', onLanguage);
    }, []);

    const latest = useRef({ notes, userId });
    latest.current = { notes, userId };

    // A cheap fingerprint: the list changes size, a note is edited, a note locks or unlocks.
    let newest = 0;
    let locked = 0;
    for (const note of notes) {
        newest = Math.max(newest, time(note.updated_at), time(note.content_updated_at));
        if (note.locked) locked++;
    }
    const fingerprint = `${userId}:${notes.length}:${newest}:${locked}`;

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
            // Back in the app: rates, weather and news that are due are asked for.
            if (state === 'active') void refreshWidgetData();
        });
        return () => subscription.remove();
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
