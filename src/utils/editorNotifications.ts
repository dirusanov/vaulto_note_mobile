export type EditorTransientResultSurface = 'undo' | 'slowDeviceHint' | 'toast' | 'inlineNotice' | null;

/**
 * The editor has one bottom notification slot. Undo keeps its existing first
 * priority; a new toast replaces the previous toast and temporarily takes the
 * slot ahead of the non-blocking agent notice. Blocking modals show none.
 */
export const editorTransientResultSurface = ({
    undoMessage,
    slowDeviceHint,
    toastMessage,
    inlineNoticeMessage,
    blockingModalVisible,
}: {
    undoMessage: string | null;
    slowDeviceHint: boolean;
    toastMessage: string | null;
    inlineNoticeMessage: string | null;
    blockingModalVisible: boolean;
}): EditorTransientResultSurface => {
    if (blockingModalVisible) return null;
    if (undoMessage) return 'undo';
    if (slowDeviceHint) return 'slowDeviceHint';
    if (toastMessage) return 'toast';
    if (inlineNoticeMessage) return 'inlineNotice';
    return null;
};
