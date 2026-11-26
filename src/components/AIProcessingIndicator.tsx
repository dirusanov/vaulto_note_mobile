import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { spacing } from '../theme/spacing';
import { typography } from '../theme/typography';
import { createStyles } from '../theme/createStyles';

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
    transcribingOnDevice?: boolean;
    onOpenSettings?: () => void;
}

/** A quiet, in-flow activity area under the editor header; never a floating card. */
export const AIProcessingIndicator: React.FC<AIProcessingIndicatorProps> = ({
    visible,
    tasks = [],
    onCancelTask,
    transcribing = false,
    transcribingOnDevice = false,
    onOpenSettings,
}) => {
    const { t } = useTranslation();
    const [elapsed, setElapsed] = useState(0);
    const transcriptionTask = tasks.find((task) => task.isTranscribing);
    const activityTasks = tasks.filter((task) => !task.isTranscribing);
    const transcriptionActive = transcribing || !!transcriptionTask;

    useEffect(() => {
        setElapsed(0);
        if (!transcriptionActive) return;
        const started = Date.now();
        const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
        return () => clearInterval(timer);
    }, [transcriptionActive]);

    if (!visible || (tasks.length === 0 && !transcribing)) return null;

    const transcriptionLabel = transcriptionTask?.text || (transcribingOnDevice
        ? t('voice.transcribingLocal', 'Transcribing on this device…')
        : t('voice.transcribingCloud', 'Transcribing in the cloud…'));

    return (
        <View style={styles.inlineContainer}>
            <ScrollView
                style={styles.activityList}
                contentContainerStyle={styles.activityContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
            >
                {transcriptionActive && (
                    <View style={styles.taskRow}>
                        <MaterialIcons name="graphic-eq" size={20} color={colors.primary} style={styles.activityIcon} />
                        <View style={styles.textContainer}>
                            <Text style={styles.title}>
                                {transcriptionLabel}
                                {elapsed >= 3 ? ` · ${t('voice.processingSeconds', '{{seconds}} s', { seconds: elapsed })}` : ''}
                            </Text>
                            {transcribingOnDevice && elapsed >= 30 && (
                                <>
                                    <Text style={styles.subtitle}>
                                        {t('voice.slowOnDevice', 'This recording is still processing on the device. For future recordings, cloud processing may be faster when online.')}
                                    </Text>
                                    {!!onOpenSettings && (
                                        <TouchableOpacity
                                            onPress={onOpenSettings}
                                            accessibilityRole="button"
                                            style={styles.settingsButton}
                                        >
                                            <Text style={styles.settingsText}>{t('common.settings', 'Settings')}</Text>
                                        </TouchableOpacity>
                                    )}
                                </>
                            )}
                        </View>
                    </View>
                )}
                {activityTasks.map((task, index) => {
                    const isImprovement = task.kind === 'improvement';
                    const title = isImprovement && task.text
                        ? task.text
                        : t('aux.aiWorking', 'Working on your text…');
                    const detail = isImprovement
                        ? (task.text ? t('aux.aiWorking', 'Working on your text…') : '')
                        : task.text;

                    return (
                        <View key={task.id} style={[styles.taskRow, (transcriptionActive || index > 0) && styles.taskRowFollowing]}>
                            <ActivityIndicator size="small" color={colors.primary} style={styles.activityIcon} />
                            <View style={styles.textContainer}>
                                <Text style={styles.title}>{title}</Text>
                                {!!detail && (
                                    <Text style={styles.subtitle}>
                                        {isImprovement
                                            ? detail
                                            : t('edit.tasks.quoted', '“{{quote}}”', { quote: detail })}
                                    </Text>
                                )}
                            </View>
                            {!!onCancelTask && (
                                <TouchableOpacity
                                    accessibilityRole="button"
                                    accessibilityLabel={t('a11y.cancelTask', 'Cancel task')}
                                    onPress={() => onCancelTask(task.id)}
                                    activeOpacity={0.7}
                                    style={styles.taskCancelButton}
                                >
                                    <MaterialIcons name="close" size={18} color={colors.textSecondary} />
                                </TouchableOpacity>
                            )}
                        </View>
                    );
                })}
            </ScrollView>
        </View>
    );
};

const styles = createStyles(() => ({
    inlineContainer: {
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        marginBottom: spacing.xs,
    },
    activityList: {
        flexGrow: 0,
        // A long queue remains usable without pushing the editor off screen.
        maxHeight: 220,
    },
    activityContent: {
        paddingBottom: spacing.xs,
    },
    taskRow: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 44,
        paddingVertical: spacing.xs,
        gap: spacing.s,
    },
    taskRowFollowing: {
        marginTop: spacing.xs,
    },
    activityIcon: {
        width: 20,
        height: 20,
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
    },
    textContainer: {
        flex: 1,
        flexShrink: 1,
    },
    title: {
        ...typography.bodySmall,
        fontWeight: '500',
        color: colors.text,
    },
    subtitle: {
        ...typography.caption,
        color: colors.textSecondary,
        marginTop: 2,
    },
    taskCancelButton: {
        width: 44,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
        marginEnd: -spacing.s,
    },
    settingsButton: {
        minHeight: 44,
        alignSelf: 'flex-start',
        justifyContent: 'center',
        paddingVertical: spacing.xs,
    },
    settingsText: {
        ...typography.bodySmall,
        color: colors.primary,
        fontWeight: '600',
    },
}));
