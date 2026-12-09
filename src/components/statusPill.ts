import { useEffect, useRef, useState } from 'react';
import { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import { colors, isDarkScheme } from '../theme/colors';
import { spacing } from '../theme/spacing';

/**
 * One look for everything the editor says in passing: progress ("Transcribing…"),
 * a result with Undo, a short confirmation. They share one place above the
 * microphone and replace each other there, so the note itself never moves.
 */
export const statusPillStyle = () => ({
    alignSelf: 'center' as const,
    // Never wider than the screen (large text, long languages): the text wraps.
    maxWidth: '100%' as const,
    minHeight: 48,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.s,
    paddingStart: spacing.m,
    paddingEnd: spacing.m,
    paddingVertical: spacing.s,
    borderRadius: 24,
    // Opaque: Android draws an elevation shadow through a translucent fill as a grey box.
    backgroundColor: colors.surfaceElevated,
    borderWidth: isDarkScheme() ? 1 : 0,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDarkScheme() ? 0.3 : 0.1,
    shadowRadius: 8,
    elevation: 3,
});

export const statusPillText = () => ({
    flexShrink: 1,
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
    // Android adds font padding above the glyphs: the text would sit high next to icons.
    includeFontPadding: false,
});

export const statusPillAction = () => ({
    color: colors.primary,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600' as const,
});

/** Calm in and out: no spring, no slide from far away. */
export const STATUS_PILL_ENTERING = FadeIn.duration(160);
export const STATUS_PILL_EXITING = FadeOut.duration(140);
/** Progress rises a little into place, like the original loader card. */
export const STATUS_LOADER_ENTERING = FadeInDown.duration(260);

/**
 * Shown only after `showDelay` (quick work never flashes a pill) and kept for
 * `hideDelay` after it ends (one step handing over to the next — transcription
 * to the voice command — does not blink).
 */
export const useSettledVisibility = (visible: boolean, showDelay = 400, hideDelay = 300): boolean => {
    const [shown, setShown] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        if (visible === shown) return;
        timer.current = setTimeout(() => {
            timer.current = null;
            setShown(visible);
        }, visible ? showDelay : hideDelay);
        return () => {
            if (timer.current) clearTimeout(timer.current);
            timer.current = null;
        };
    }, [visible, shown, showDelay, hideDelay]);
    return shown;
};
