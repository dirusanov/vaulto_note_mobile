import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import JSZip from 'jszip';
import type { Note } from '../api/notes';
import { richContentToMarkdown } from '../utils/richContent';
import { stripStoredTitleMarkdown } from '../utils/markdownUtils';
import { extractAudioEmbedPaths } from '../utils/audioEmbeds';
import { audioExtension, audioMimeType } from '../utils/audioFormat';
import { AudioService } from './AudioService';
import { getVoiceRecordingsLocal } from './DatabaseService';
import {
    audioEntryNames,
    audioFileBaseName,
    estimatedAudioBytes,
    ExportSummary,
    ImportedNote,
    noteToMarkdownFile,
    parseKeepNote,
    parseTextNote,
    pickNoteAudioFiles,
    safeFileName,
    summarizeExport,
} from '../utils/noteTransferFormat';

const MAX_IMPORT = 1000;

export interface ExportResult {
    exported: number;
    /** Protected notes are never written out in plain text. */
    skippedProtected: number;
    /** Recordings added to the ZIP (only when asked for). */
    audioFiles?: number;
}

export interface ExportOptions {
    /** Add the recordings stored on this device, decrypted, under recordings/. */
    includeAudio?: boolean;
    /** Owner of the local voice_recordings rows. */
    userId?: string | null;
}

const toFileUri = (path: string): string => (/^[a-z][a-z0-9+.-]*:\/\//i.test(path) ? path : `file://${path}`);

/** Notes whose text (and recordings) may leave the app in plain form. */
const isReadableForExport = (note: Note): boolean =>
    !note.deleted && !note.pending_delete && !note.locked && !note.is_protected;

/** Stored size of each recording file that is really on this device. */
const presentAudioFiles = async (paths: string[]): Promise<Array<{ path: string; size: number }>> => {
    const present: Array<{ path: string; size: number }> = [];
    for (const path of paths) {
        const info = await FileSystem.getInfoAsync(toFileUri(path)).catch(() => null);
        if (info?.exists && !info.isDirectory) present.push({ path, size: 'size' in info ? info.size || 0 : 0 });
    }
    return present;
};

/**
 * Every recording of a note: its own, the ones added later (voice_recordings)
 * and audio cards in the text of any version. Paths only; files may be gone.
 */
export const noteAudioPaths = async (note: Note, userId?: string | null): Promise<string[]> => {
    const recordings = userId ? await getVoiceRecordingsLocal(userId, note.id).catch(() => []) : [];
    const texts = [note.content || '', ...(note.improvements || []).filter((v) => !v.deleted).map((v) => v.content || '')];
    return pickNoteAudioFiles({
        mainPath: note.audio_file_path,
        recordings: [...(note.voice_files || []), ...recordings],
        embeddedPaths: texts.flatMap((text) => extractAudioEmbedPaths(text)),
    });
};

export interface AudioExportPlan {
    files: number;
    /** Approximate size of the recordings once decrypted. */
    bytes: number;
}

/** How many recordings an export "with recordings" would add, and roughly how big. */
export const planNotesAudio = async (notes: Note[], userId?: string | null): Promise<AudioExportPlan> => {
    let files = 0;
    let stored = 0;
    for (const note of notes) {
        if (!isReadableForExport(note)) continue;
        const present = await presentAudioFiles(await noteAudioPaths(note, userId));
        files += present.length;
        stored += present.reduce((sum, file) => sum + file.size, 0);
    }
    return { files, bytes: estimatedAudioBytes(stored) };
};

const SHARE_DIR = () => `${FileSystem.cacheDirectory}audio-share/`;
// The receiving app has read the file long before this.
const scheduleDelete = (uri: string) => {
    setTimeout(() => { void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined); }, 60_000);
};

export type ShareAudioResult = 'shared' | 'missing';

/**
 * Hands a note's own recording(s) to the share sheet under a readable name
 * ("<title> <date>.m4a"). Recordings are stored encrypted, so each one is
 * decrypted into a private cache folder that is cleared afterwards. Several
 * recordings (a note with added takes) go out as one ZIP, since a share sheet
 * takes a single file. A meeting is already one joined file.
 * Returns 'missing' when none of the files is on this device (not downloaded
 * yet, or deleted).
 */
export const shareNoteAudio = async (input: { title: string; createdAt?: string | null; paths: string[] }): Promise<ShareAudioResult> => {
    const present = await presentAudioFiles(input.paths);
    if (present.length === 0) return 'missing';
    if (!FileSystem.cacheDirectory) throw new Error('Export cache unavailable');
    const dir = SHARE_DIR();
    // Leftovers of an earlier share: plaintext audio never stays around.
    await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => undefined);
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    const base = audioFileBaseName(input.title, input.createdAt);

    let uri: string;
    let mimeType: string;
    if (present.length === 1) {
        const plain = await AudioService.readAudioBase64(present[0].path);
        const [name] = audioEntryNames(base, [audioExtension(plain, present[0].path)]);
        uri = `${dir}${encodeURIComponent(name)}`;
        mimeType = audioMimeType(plain, present[0].path);
        await FileSystem.writeAsStringAsync(uri, plain, { encoding: FileSystem.EncodingType.Base64 });
    } else {
        const zip = new JSZip();
        const payloads: string[] = [];
        for (const file of present) payloads.push(await AudioService.readAudioBase64(file.path));
        const names = audioEntryNames(base, payloads.map((plain, index) => audioExtension(plain, present[index].path)));
        // Audio is already compressed: store it as is.
        payloads.forEach((plain, index) => zip.file(names[index], plain, { base64: true, compression: 'STORE' }));
        const archive = await zip.generateAsync({ type: 'base64' });
        uri = `${dir}${encodeURIComponent(`${base}.zip`)}`;
        mimeType = 'application/zip';
        await FileSystem.writeAsStringAsync(uri, archive, { encoding: FileSystem.EncodingType.Base64 });
    }
    try {
        await Sharing.shareAsync(uri, {
            mimeType,
            dialogTitle: 'Vaulto',
            ...(mimeType === 'application/zip' ? { UTI: 'public.zip-archive' } : {}),
        });
    } finally {
        scheduleDelete(uri);
    }
    return 'shared';
};

const exportedText = (note: Note) => {
    const active = note.improvements?.find((improvement) => improvement.is_active);
    const title = stripStoredTitleMarkdown(note.title || '').trim();
    const markdown = richContentToMarkdown(active?.content || note.content || '').trim();
    return { title, markdown };
};

/**
 * What exportNotesAsZip would write, without writing it: shown to the user
 * before the export so a ZIP of texts is not mistaken for a full backup.
 */
export const planNotesExport = (notes: Note[]): ExportSummary => summarizeExport(notes, (note) => {
    const { title, markdown } = exportedText(note);
    return !!(title || markdown);
});

/**
 * All readable notes as Markdown files in one ZIP, handed to the share sheet
 * (Files, Drive, mail...). Each note uses its active version. Recordings are
 * added (decrypted, under recordings/) only with includeAudio; drawings and
 * the other versions stay in the app.
 */
export const exportNotesAsZip = async (notes: Note[], options: ExportOptions = {}): Promise<ExportResult> => {
    const zip = new JSZip();
    const used = new Set<string>();
    const usedAudio = new Set<string>();
    let exported = 0;
    let skippedProtected = 0;
    let audioFiles = 0;
    for (const note of notes) {
        if (note.deleted || note.pending_delete || note.locked) continue;
        if (note.is_protected) {
            skippedProtected += 1;
            continue;
        }
        const { title, markdown } = exportedText(note);
        let stem = '';
        if (title || markdown) {
            const name = safeFileName(title || markdown.split('\n')[0].replace(/^[#>*\-\s[\]x]+/, ''), used);
            zip.file(name, noteToMarkdownFile(title, markdown, note.created_at));
            stem = name.replace(/\.md$/, '');
            exported += 1;
        }
        if (!options.includeAudio) continue;
        const present = await presentAudioFiles(await noteAudioPaths(note, options.userId));
        if (present.length === 0) continue;
        // Recordings sit next to their note's text: "Call.md" and recordings/"Call.m4a".
        const payloads: string[] = [];
        for (const file of present) {
            try {
                payloads.push(await AudioService.readAudioBase64(file.path));
            } catch (error) {
                console.warn('[NotesTransfer] Could not read a recording', error);
            }
        }
        if (payloads.length === 0) continue;
        const names = audioEntryNames(
            stem || audioFileBaseName('', note.created_at),
            payloads.map((plain) => audioExtension(plain)),
            usedAudio,
        );
        payloads.forEach((plain, index) => zip.file(`recordings/${names[index]}`, plain, { base64: true, compression: 'STORE' }));
        audioFiles += payloads.length;
    }
    if (exported === 0 && audioFiles === 0) return { exported, skippedProtected, audioFiles };

    const base64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
    const stamp = new Date().toISOString().slice(0, 10);
    const uri = `${FileSystem.cacheDirectory}Vaulto-notes-${stamp}.zip`;
    await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
    try {
        await Sharing.shareAsync(uri, { mimeType: 'application/zip', dialogTitle: 'Vaulto', UTI: 'public.zip-archive' });
    } finally {
        // The share sheet has its own copy by now.
        setTimeout(() => { void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined); }, 60_000);
    }
    return { exported, skippedProtected, audioFiles };
};

const parseEntry = (name: string, text: string): ImportedNote | null => {
    if (/\.json$/i.test(name)) return parseKeepNote(text);
    if (/\.(md|markdown|txt)$/i.test(name)) return parseTextNote(text, name.split('/').pop() || name);
    return null;
};

/**
 * Lets the user pick files (.md, .txt, .zip, Google Keep Takeout .json or a
 * Takeout .zip) and returns the notes found. Nothing is created here.
 */
export const pickNotesToImport = async (): Promise<ImportedNote[] | null> => {
    const picked = await DocumentPicker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: true,
        type: ['text/*', 'application/zip', 'application/json', 'application/octet-stream', 'text/markdown'],
    });
    if (picked.canceled) return null;

    const notes: ImportedNote[] = [];
    for (const asset of picked.assets) {
        const name = asset.name || asset.uri;
        try {
            if (/\.zip$/i.test(name) || asset.mimeType === 'application/zip') {
                const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
                const zip = await JSZip.loadAsync(base64, { base64: true });
                for (const entry of Object.values(zip.files)) {
                    if (entry.dir || notes.length >= MAX_IMPORT) continue;
                    // Takeout ships HTML twins of every Keep note; the JSON is enough.
                    if (/\.(json|md|markdown|txt)$/i.test(entry.name)) {
                        const note = parseEntry(entry.name, await entry.async('string'));
                        if (note) notes.push(note);
                    }
                }
            } else {
                const note = parseEntry(name, await FileSystem.readAsStringAsync(asset.uri));
                if (note) notes.push(note);
            }
        } catch (error) {
            console.warn('[NotesTransfer] Could not read', name, error);
        }
        if (notes.length >= MAX_IMPORT) break;
    }
    return notes.slice(0, MAX_IMPORT);
};
