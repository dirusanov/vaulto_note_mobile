import { useEffect, useRef, useState } from 'react';
import { getTranscriptionLanguage } from '../utils/storage';
import { startLiveSession, type LiveSession } from '../services/liveTranscription';
import {
    EMPTY_LIVE_TRANSCRIPT,
    applyLiveResult,
    endLiveSession,
    type LiveTranscriptState,
} from '../utils/liveTranscript';
import { nextRestart, type RestartState } from '../utils/liveRestart';

/**
 * Runs the phone's recognizer while `active` (recording, not paused) and
 * collects what it hears. Pausing keeps the text; a new `resetKey` (a new
 * recording) clears it and tries again even if the last one gave up.
 */
export const useLiveTranscript = (active: boolean, resetKey: number) => {
    const [transcript, setTranscript] = useState<LiveTranscriptState>(EMPTY_LIVE_TRANSCRIPT);
    const unavailableRef = useRef(false);
    const restartRef = useRef<RestartState>({ fastFailures: 0 });
    const heardRef = useRef(false);

    // A new recording starts clean.
    useEffect(() => {
        setTranscript(EMPTY_LIVE_TRANSCRIPT);
        unavailableRef.current = false;
        restartRef.current = { fastFailures: 0 };
        heardRef.current = false;
    }, [resetKey]);

    useEffect(() => {
        if (!active || unavailableRef.current) return;

        let disposed = false;
        let session: LiveSession | null = null;
        let restartTimer: ReturnType<typeof setTimeout> | null = null;

        const giveUp = (reason: string) => {
            if (__DEV__) console.log('[LiveTranscript] unavailable:', reason);
            unavailableRef.current = true;
        };

        const begin = async () => {
            const language = await getTranscriptionLanguage().catch(() => 'auto');
            if (disposed) return;
            const started = await startLiveSession(language, {
                onResult: (text, isFinal) => {
                    if (disposed) return;
                    if (text) heardRef.current = true;
                    setTranscript((prev) => applyLiveResult(prev, text, isFinal));
                },
                onEnd: (ranMs) => {
                    if (disposed) return;
                    session = null;
                    setTranscript(endLiveSession);
                    const decision = nextRestart(restartRef.current, ranMs, heardRef.current);
                    restartRef.current = decision.state;
                    if (decision.delayMs === null) {
                        giveUp('keeps failing');
                        return;
                    }
                    restartTimer = setTimeout(() => { void begin(); }, decision.delayMs);
                },
                onUnavailable: (reason) => {
                    if (disposed) return;
                    session = null;
                    setTranscript(endLiveSession);
                    giveUp(reason);
                },
            }, () => disposed);
            if (disposed) {
                started?.stop();
                return;
            }
            session = started;
        };

        void begin();

        return () => {
            disposed = true;
            if (restartTimer) clearTimeout(restartTimer);
            session?.stop();
            session = null;
            setTranscript(endLiveSession);
        };
    }, [active, resetKey]);

    return transcript;
};
