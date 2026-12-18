import { NativeModules, Platform, Share } from 'react-native';

const native = NativeModules.VaultoShareIntent as
    | { shareText?: (text: string, subject: string | null, dialogTitle: string | null) => Promise<void> }
    | undefined;

/**
 * Opens the system share sheet for plain text. On Android Vaulto is left out of
 * the chooser: it accepts shared text, and picking it turned the note (or the
 * recovery code) into a new note. iOS does not list the app itself.
 */
export const shareText = async (message: string, title?: string): Promise<void> => {
    if (Platform.OS === 'android' && native?.shareText) {
        await native.shareText(message, title ?? null, null);
        return;
    }
    await Share.share(title ? { message, title } : { message });
};
