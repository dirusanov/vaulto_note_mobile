import { useEffect, useRef, useState } from 'react';
import { getTranscriptionLanguage } from '../utils/storage';
import { offerMissingSpeechModels, startLiveSession, type LiveSession, type LiveSessionOptions } from '../services/liveTranscription';
import {
    EMPTY_LIVE_TRANSCRIPT,
    applyLiveResult,
    endLiveSession,
    type LiveTranscriptState,
} from '../utils/liveTranscript';
import { nextRestart, type RestartState } from '../utils/liveRestart';
import { getHeardLanguages, phoneLocaleTags } from '../services/heardLanguages';
import { pickLiveLanguage } from '../utils/speechLanguage';

export interface LiveTranscriptOptions extends LiveSessionOptions {
    /** Listen in this language instead of the app setting ('auto' follows the phone). */
    language?: string;
    /** The recognizer switched to or confirmed a language (Android 14+). */
    onLanguage?: (language: string, confidence: number) => void;
}

/**
 * Runs the phone's recognizer while `active` (recording, not paused) and
 * collects what it hears. Pausing keeps the text; a new `resetKey` (a new
 * recording) clears it and tries again even if the last one gave up.
 * Options are read when a session starts.
 */
export const useLiveTranscript = (active: boolean, resetKey: number, options?: LiveTranscriptOptions) => {
    const optionsRef = useRef(options);
    optionsRef.current = options;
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
            // The language chosen in settings; with "auto", the one this person was
            // last heard speaking (a Russian speaker on an English phone gets Russian).
            const wanted = optionsRef.current?.language;
            const setting = wanted ? '' : await getTranscriptionLanguage().catch(() => 'auto');
            const language = wanted || pickLiveLanguage(setting, phoneLocaleTags(), await getHeardLanguages());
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
                onLanguage: (detected, confidence) => {
                    if (!disposed) optionsRef.current?.onLanguage?.(detected, confidence);
                },
                onUnavailable: (reason) => {
                    if (disposed) return;
                    session = null;
                    setTranscript(endLiveSession);
                    giveUp(reason);
                },
            }, () => disposed, { switchLanguages: optionsRef.current?.switchLanguages });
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

    // Once the recorder is gone (not merely paused), the missing offline
    // languages may be offered: never with a dialog over a recording.
    useEffect(() => () => { void offerMissingSpeechModels(); }, []);

    return transcript;
};
