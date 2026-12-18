import React, { useEffect } from 'react';
import { Linking } from 'react-native';
import { DefaultTheme, DarkTheme, NavigationContainer, NavigationState } from '@react-navigation/native';
import { AppNavigator } from './AppNavigator';
import { colors } from '../theme/colors';
import { useTheme } from '../theme/ThemeContext';
import { flushPendingDeepLink, handleDeepLink, navigationRef } from './deepLinks';
import { useShareIntake } from '../services/shareIntake';
import { useTranscriptionResume } from '../services/transcriptionResume';
import { useNotesContext } from '../contexts/NotesContext';
import { useNoteShortcutLabels } from '../services/noteShortcuts';
import { useNotificationRouting } from '../services/notifications';
import { requestPendingTranscriptionRetry, usePendingTranscriptionRetry } from '../services/pendingTranscriptionRetry';
import { useRecordingIntakeRecovery } from '../services/recordingIntake';
// Recording takes the CPU from transcriptions nobody is waiting for.
import '../services/recordingPriority';

// The ThemeProvider remounts the tree when the color scheme changes; the last
// navigation state is kept here so the user stays on the screen they were on.
let lastNavigationState: NavigationState | undefined;
// The launch link is handled once, not again when a theme change remounts this.
let initialUrlHandled = false;

export const RootNavigator = () => {
    const { scheme } = useTheme();
    const { createNote, getAllNotes, isHydrated } = useNotesContext();
    useNoteShortcutLabels(getAllNotes(), isHydrated);
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    const theme = {
        ...base,
        colors: {
            ...base.colors,
            primary: colors.primary,
            background: colors.background,
            card: colors.surface,
            text: colors.text,
            border: colors.border,
        },
    };

    // Widget, Quick Settings tile and notification taps arrive as deep links.
    useEffect(() => {
        if (!initialUrlHandled) {
            initialUrlHandled = true;
            void Linking.getInitialURL().then(handleDeepLink).catch(() => undefined);
        }
        const subscription = Linking.addEventListener('url', ({ url }) => handleDeepLink(url));
        return () => subscription.remove();
    }, []);

    useShareIntake(createNote);
    // A transcription Android may have killed (its service start was refused)
    // goes back to the background retry, without opening the note.
    useTranscriptionResume(getAllNotes, isHydrated, (noteId) => {
        void requestPendingTranscriptionRetry('resume', noteId);
    });
    useNotificationRouting();
    // Recordings still without text are transcribed without opening their note.
    usePendingTranscriptionRetry();
    // Shared files and recordings a killed app left half-saved are finished (and queued).
    useRecordingIntakeRecovery();

    return (
        <NavigationContainer
            ref={navigationRef}
            theme={theme}
            initialState={lastNavigationState}
            onReady={flushPendingDeepLink}
            onStateChange={(state) => { lastNavigationState = state; }}
        >
            <AppNavigator initialRouteName="NotesList" />
        </NavigationContainer>
    );
};
