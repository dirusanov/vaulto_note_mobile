import { AudioService } from './AudioService';
import { claimLocalWhisperForRecording } from './LocalWhisperService';

/**
 * The person is always first: while the microphone records, a transcription
 * the app runs on its own (the background retry) or one the person left (they
 * went back from its note) stops at once, and none of them starts, so the
 * recording does not fight Whisper for the CPU (utils/whisperPriority). The
 * stopped recording stays queued and is transcribed after.
 */
let endClaim: (() => void) | null = null;

AudioService.onRecordingActivity((recording) => {
    if (recording) {
        if (!endClaim) endClaim = claimLocalWhisperForRecording();
        return;
    }
    endClaim?.();
    endClaim = null;
});

export {};
