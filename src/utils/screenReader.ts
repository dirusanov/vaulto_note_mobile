import { AccessibilityInfo } from 'react-native';

/**
 * Screen-reader state, kept current, for timers and announcements: someone
 * swiping through the screen needs far longer to reach a toast's Undo, and
 * VoiceOver ignores accessibilityLiveRegion (Android only), so new notices are
 * announced explicitly.
 */
let screenReaderOn = false;
void AccessibilityInfo.isScreenReaderEnabled()
    .then((value) => { screenReaderOn = value; })
    .catch(() => undefined);
AccessibilityInfo.addEventListener?.('screenReaderChanged', (value: boolean) => { screenReaderOn = value; });

/** How long a notice with an action stays: much longer with a screen reader. */
export const readableTimeout = (ms: number): number => (screenReaderOn ? Math.max(ms * 4, 60000) : ms);

/** Reads a new notice aloud when a screen reader is on (no-op otherwise). */
export const announceNotice = (message: string | null | undefined): void => {
    if (screenReaderOn && message) AccessibilityInfo.announceForAccessibility(message);
};
