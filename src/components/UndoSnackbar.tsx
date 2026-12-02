import React, { useEffect } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../theme/spacing';
import { createStyles } from '../theme/createStyles';
import { announceNotice } from '../utils/screenReader';
import {
    STATUS_PILL_ENTERING,
    STATUS_PILL_EXITING,
    statusPillAction,
    statusPillStyle,
    statusPillText,
} from './statusPill';

/** How long an undoable action waits before it is applied for good. */
export const UNDO_WINDOW_MS = 8000;

interface UndoSnackbarProps {
    message: string | null;
    onUndo: () => void;
    /** Button text; "Undo" by default. */
    actionLabel?: string;
    /** Laid out by the parent (the editor's bottom stack) instead of floating. */
    docked?: boolean;
}

/** A small pill offering to take back an action that was applied immediately. */
export const UndoSnackbar = ({ message, onUndo, actionLabel, docked = false }: UndoSnackbarProps) => {
    const { t } = useTranslation();
    const insets = useSafeAreaInsets();
    // Announced here only: a live region as well would be read twice on TalkBack.
    useEffect(() => { announceNotice(message); }, [message]);
    if (!message) return null;
    const pill = (
        <Animated.View entering={STATUS_PILL_ENTERING} exiting={STATUS_PILL_EXITING} key={message} style={styles.bounds}>
            <View style={styles.pill}>
                <Text style={styles.message} numberOfLines={3}>{message}</Text>
                <TouchableOpacity onPress={onUndo} style={styles.undoButton} accessibilityRole="button">
                    <Text style={styles.undo}>{actionLabel || t('edit.versions.undo', 'Undo')}</Text>
                </TouchableOpacity>
            </View>
        </Animated.View>
    );
    if (docked) return pill;
    return (
        <View
            pointerEvents="box-none"
            // Sits above the floating mic button so taps reach Undo, not the mic.
            style={[styles.wrapper, { bottom: Math.max(insets.bottom, spacing.m) + 132 }]}
        >
            {pill}
        </View>
    );
};

const styles = createStyles(() => ({
    // Bounded by the slot (screen width minus margins), up to 560 on tablets.
    bounds: {
        maxWidth: 560,
        width: '100%',
        alignItems: 'center',
    },
    wrapper: {
        position: 'absolute',
        left: spacing.m,
        right: spacing.m,
        alignItems: 'center',
        zIndex: 1000,
        elevation: 12,
    },
    pill: {
        ...statusPillStyle(),
        gap: spacing.m,
    },
    // 48 dp tall (Material minimum) while the pill itself stays slim.
    undoButton: {
        minHeight: 48,
        justifyContent: 'center',
        paddingHorizontal: spacing.s,
        marginVertical: -spacing.s,
        marginEnd: -spacing.s,
    },
    message: {
        ...statusPillText(),
    },
    undo: {
        ...statusPillAction(),
    },
}));
