export type RootStackParamList = {
    SignIn: undefined;
    SignUp: undefined;
    LegalAcceptance: { legalToken: string; provider?: 'google' | 'email' | string };
    NotesList: { startRecordingAt?: number; shortcutNoteId?: string } | undefined;
    NoteEdit: {
        noteId?: string;
        initialRecording?: any;
        initialTranscribe?: boolean;
        /** Shared audio is someone else's speech: always plain text, never a command. */
        initialDictateOnly?: boolean;
        initialStorageScope?: 'sync' | 'local_only';
        initialPrivacy?: 'normal' | 'hidden';
        /** Text shared from another app ("Share -> Vaulto"). */
        sharedText?: string;
        /** Created from the list filtered by this tag: the note gets it when the user leaves it. */
        initialTag?: string;
        /** "Handwritten note": a new note that opens straight on a blank drawing. */
        initialDrawing?: boolean;
    };
    /** section: scroll to that group on open (the AI sign-in prompt links to Voice & AI). */
    Settings: { section?: 'voice' } | undefined;
    Trash: undefined;
    AskNotes: { question?: string; recentDays?: number } | undefined;
};
