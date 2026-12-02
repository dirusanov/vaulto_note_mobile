import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import Animated from 'react-native-reanimated';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { createStyles } from '../theme/createStyles';
import { announceNotice } from '../utils/screenReader';
import {
    STATUS_PILL_ENTERING,
    STATUS_PILL_EXITING,
    statusPillStyle,
    statusPillText,
    useSettledVisibility,
} from './statusPill';

export interface AIActiveTask {
    id: string;
    text: string;
    isTranscribing?: boolean;
    /** Manual Improve actions have a preset name; agent tasks have the spoken request. */
    kind?: 'improvement' | 'agent';
}

interface AIProcessingIndicatorProps {
    visible: boolean;
    tasks: AIActiveTask[];
    onCancelTask?: (taskId: string) => void;
    transcribing?: boolean;
    /** A notice holds the slot for now: hidden, but its clock keeps running. */
    suppressed?: boolean;
}

const formatElapsed = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * One small floating pill above the microphone while something is being done:
 * "Transcribing…", then "Working…" for a voice command. One line, no details
 * about where it runs, and it never takes layout space, so the note stays put.
 */
export const AIProcessingIndicator: React.FC<AIProcessingIndicatorProps> = ({
    visible,
    tasks = [],
    onCancelTask,
    transcribing = false,
    suppressed = false,
}) => {
    const { t } = useTranslation();
    const [elapsed, setElapsed] = useState(0);
    const workTasks = tasks.filter((task) => !task.isTranscribing);
    const transcriptionActive = transcribing || tasks.some((task) => task.isTranscribing);
    const active = visible && (workTasks.length > 0 || transcriptionActive);
    const shown = useSettledVisibility(active);

    useEffect(() => {
        setElapsed(0);
        if (!transcriptionActive) return;
        const started = Date.now();
        const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
        return () => clearInterval(timer);
    }, [transcriptionActive]);

    let label: string;
    if (workTasks.length > 1) {
        label = t('aux.aiWorkingCount', 'Working · {{count}}', { count: workTasks.length });
    } else if (workTasks.length === 1 && workTasks[0].kind === 'improvement' && workTasks[0].text) {
        label = `${workTasks[0].text}…`;
    } else if (workTasks.length === 1) {
        label = t('aux.aiWorkingShort', 'Working…');
    } else {
        // Long recordings: a quiet clock says it is still going.
        label = t('voice.transcribing', 'Transcribing…')
            + (elapsed >= 10 ? ` ${formatElapsed(elapsed)}` : '');
    }

    // While fading out after the work ended, keep saying the last thing.
    const lastRef = useRef({ label, taskIds: [] as string[], spinner: false });
    if (active) {
        lastRef.current = {
            label,
            taskIds: onCancelTask ? workTasks.map((task) => task.id) : [],
            spinner: workTasks.length > 0,
        };
    }
    const content = lastRef.current;

    // Said once when it appears, not on every tick of the clock.
    const announcedRef = useRef(false);
    useEffect(() => {
        if (shown && !announcedRef.current) {
            announcedRef.current = true;
            announceNotice(lastRef.current.label);
        }
        if (!shown) announcedRef.current = false;
    }, [shown]);

    if (!shown || suppressed) return null;

    return (
        <Animated.View entering={STATUS_PILL_ENTERING} exiting={STATUS_PILL_EXITING} style={styles.pill}>
            {content.spinner ? (
                <ActivityIndicator size="small" color={colors.primary} />
            ) : (
                <MaterialIcons name="graphic-eq" size={18} color={colors.primary} />
            )}
            <Text style={styles.text} numberOfLines={1}>{content.label}</Text>
            {content.taskIds.length > 0 && (
                <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t('a11y.cancelTask', 'Cancel task')}
                    // The ids it showed, also while it fades out after the work ended.
                    onPress={() => content.taskIds.forEach((id) => onCancelTask?.(id))}
                    hitSlop={8}
                    style={styles.cancel}
                >
                    <MaterialIcons name="close" size={18} color={colors.textSecondary} />
                </TouchableOpacity>
            )}
        </Animated.View>
    );
};

const styles = createStyles(() => ({
    pill: statusPillStyle(),
    text: statusPillText(),
    cancel: {
        width: 36,
        height: 36,
        alignItems: 'center',
        justifyContent: 'center',
        marginVertical: -4,
        marginEnd: -10,
    },
}));
