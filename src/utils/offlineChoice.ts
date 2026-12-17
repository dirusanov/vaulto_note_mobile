/**
 * "Work without internet" downloads the best models for the phone, and the AI model
 * is most of that (2.7 GB of 2.9 GB on a typical phone). Someone who only wants
 * transcription without a connection needs a tenth of it, so the confirmation
 * also offers speech alone when that is a real saving.
 */
export type OfflineDownload = {
    /** null when the plan has no AI model. */
    llmKey: string | null;
    downloadBytes: number;
};

/** Offer "speech only" next to the full download. */
export const offersSpeechOnly = (full: OfflineDownload, speechOnly: OfflineDownload | null): boolean =>
    full.llmKey !== null
    && speechOnly !== null
    && speechOnly.downloadBytes > 0
    && speechOnly.downloadBytes < full.downloadBytes;
