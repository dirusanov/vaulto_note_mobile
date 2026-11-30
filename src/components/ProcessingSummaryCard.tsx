import React, { useEffect, useState } from 'react';
import { Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { MaterialIcons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { spacing } from '../theme/spacing';
import { createStyles } from '../theme/createStyles';
import { readProcessingSummary } from '../services/micRouteState';
import type { AISummary, LeavesPhone, ProcessingSummary, SpeechSummary, StorageSummary } from '../utils/micRoute';

export const answerText = (t: TFunction, s: ProcessingSummary): string => {
    const answers: Record<LeavesPhone, string> = {
        no: s.storage === 'sync_locked'
            ? t('settings.privacySummary.answerNoLocked', 'Recordings stay here while sync is locked')
            : t('settings.privacySummary.answerNo', 'Recordings never leave the device'),
        sync_only: s.storage === 'sync_e2ee'
            ? t('settings.privacySummary.answerSyncE2ee', 'Recordings leave only for sync · encrypted')
            : t('settings.privacySummary.answerSync', 'Recordings leave only for sync'),
        for_text: s.speech === 'cloud_device_offline'
            ? t('settings.privacySummary.answerTextOnline', 'Online, recordings go to Vaulto cloud only for transcription')
            : t('settings.privacySummary.answerText', 'Recordings go to Vaulto cloud only for transcription'),
    };
    return answers[s.audioLeaves];
};

const storageText = (t: TFunction, v: StorageSummary): string => ({
    device: t('settings.privacySummary.storageDevice', 'Only on this device'),
    sync_e2ee: t('settings.privacySummary.storageSyncE2ee', 'Synced, end-to-end encrypted'),
    sync: t('settings.privacySummary.storageSync', 'Synced to Vaulto cloud'),
    sync_locked: t('settings.privacySummary.storageLocked', 'Encrypted on the server · locked here'),
}[v]);

const speechText = (t: TFunction, v: SpeechSummary): string => ({
    device_always: t('settings.privacySummary.speechDeviceAlways', 'On this device, even online'),
    device_model_missing: t('settings.privacySummary.speechModelMissing', 'On this device · model not downloaded'),
    device: t('settings.privacySummary.speechDevice', 'On this device'),
    cloud_device_offline: t('settings.privacySummary.speechCloudFallback', 'Vaulto cloud · on device when offline'),
    cloud: t('settings.privacySummary.speechCloud', 'Vaulto cloud'),
    custom: t('settings.privacySummary.custom', 'Your AI service'),
}[v]);

const aiText = (t: TFunction, v: AISummary): string => ({
    device: t('settings.privacySummary.aiDevice', 'On this device'),
    cloud_device_offline: t('settings.privacySummary.aiCloudFallback', 'Vaulto cloud, text only · on device when offline'),
    cloud: t('settings.privacySummary.aiCloud', 'Vaulto cloud, text only'),
    device_needs_model: t('settings.privacySummary.aiNeedsModel', 'On this device · AI model not downloaded'),
    sign_in: t('settings.privacySummary.aiSignIn', 'Off · sign in to use'),
    custom: t('settings.privacySummary.custom', 'Your AI service'),
    none: t('settings.privacySummary.aiNone', 'Off'),
}[v]);

/** A word or two for the closed row: where a recording goes, from the same
 * answer the details give (a sync copy counts, not only speech to text). */
const shortRouteText = (t: TFunction, s: ProcessingSummary): string => {
    if (s.speech === 'custom') return t('settings.privacySummary.custom', 'Your AI service');
    if (s.audioLeaves === 'no') return t('settings.privacySummary.shortPhone', 'Device');
    if (s.audioLeaves === 'sync_only') return t('settings.privacySummary.shortSync', 'Device + sync');
    return s.speech === 'cloud_device_offline'
        ? t('settings.privacySummary.shortMixed', 'Cloud + device')
        : t('settings.privacySummary.shortCloud', 'Cloud');
};

/**
 * The top of Voice & AI: one answer to "does my recording leave the phone?",
 * then where notes are stored, where speech becomes text and where AI runs.
 * Read from the same state the recording flow uses; refreshed on every change.
 */
export const ProcessingSummaryCard = ({
    signedIn,
    syncEnabled,
    e2ee,
    vaultLocked = false,
    refreshKey,
    onChangeStorage,
}: {
    signedIn: boolean;
    syncEnabled: boolean;
    e2ee: boolean;
    /** Encrypted notes on the server, this phone's vault locked. */
    vaultLocked?: boolean;
    /** Changes whenever a setting below changes. */
    refreshKey: string;
    /** Opens the sync controls; absent when there is nothing to change (guests). */
    onChangeStorage?: () => void;
}) => {
    const { t } = useTranslation();
    const focused = useIsFocused();
    // Large text: "Change"/"Unlock" under the value, not squeezing it.
    const { fontScale } = useWindowDimensions();
    const stacked = fontScale >= 1.3;
    const [summary, setSummary] = useState<ProcessingSummary | null>(null);
    // One calm line by default; the details open on tap.
    const [expanded, setExpanded] = useState(false);

    useEffect(() => {
        if (!focused) return;
        let active = true;
        readProcessingSummary({ signedIn, syncEnabled, e2ee, vaultLocked })
            .then((next) => { if (active) setSummary(next); })
            .catch(() => undefined);
        return () => { active = false; };
    }, [focused, signedIn, syncEnabled, e2ee, vaultLocked, refreshKey]);

    // Labels show at once; values fill in without moving anything.
    const lines: { key: string; label: string; value: string; onPress?: () => void }[] = [
        {
            key: 'storage',
            label: t('settings.privacySummary.storage', 'Notes and recordings'),
            value: summary ? storageText(t, summary.storage) : ' ',
            onPress: onChangeStorage,
        },
        { key: 'speech', label: t('settings.privacySummary.speech', 'Speech to text'), value: summary ? speechText(t, summary.speech) : ' ' },
        { key: 'ai', label: t('settings.privacySummary.ai', 'AI'), value: summary ? aiText(t, summary.ai) : ' ' },
    ];

    return (
        <View style={styles.card}>
            <TouchableOpacity
                style={styles.header}
                onPress={() => setExpanded((prev) => !prev)}
                activeOpacity={0.6}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityLabel={summary
                    ? `${t('settings.privacySummary.rowTitle', 'Privacy')}: ${shortRouteText(t, summary)}`
                    : t('settings.privacySummary.rowTitle', 'Privacy')}
            >
                {/* The title never breaks mid-word: the value gives way, and with
                    large text it moves under the title. */}
                <View style={[styles.headerText, stacked && styles.headerTextStacked]}>
                    <Text style={styles.question}>
                        {t('settings.privacySummary.rowTitle', 'Privacy')}
                    </Text>
                    <Text style={[styles.value, stacked && styles.valueStacked, !summary && styles.hidden]} numberOfLines={1}>
                        {summary ? shortRouteText(t, summary) : ' '}
                    </Text>
                </View>
                <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={22} color={colors.textTertiary} />
            </TouchableOpacity>
            {expanded && <View style={styles.lines}>
                {/* The plain answer first, then where each part runs. */}
                {!!summary && <Text style={styles.answer}>{answerText(t, summary)}</Text>}
                {lines.map((line) => {
                    const body = (
                        <>
                            <View style={[styles.lineText, stacked && styles.lineTextFull]}>
                                <Text style={styles.lineLabel}>{line.label}</Text>
                                <Text style={styles.lineValue}>{line.value}</Text>
                            </View>
                            {line.onPress && (
                                <Text style={styles.change}>
                                    {line.key === 'storage' && summary?.storage === 'sync_locked'
                                        ? t('settings.ui.unlock', 'Unlock')
                                        : t('settings.privacySummary.change', 'Change')}
                                </Text>
                            )}
                        </>
                    );
                    return line.onPress ? (
                        <TouchableOpacity
                            key={line.key}
                            style={[styles.line, stacked && styles.lineStacked]}
                            onPress={line.onPress}
                            activeOpacity={0.6}
                            accessibilityRole="button"
                            accessibilityLabel={`${line.label}: ${line.value}`}
                            accessibilityHint={t('settings.privacySummary.changeStorageHint', 'Opens sync settings')}
                        >
                            {body}
                        </TouchableOpacity>
                    ) : (
                        <View key={line.key} style={styles.line} accessible accessibilityLabel={`${line.label}: ${line.value}`}>
                            {body}
                        </View>
                    );
                })}
            </View>}
        </View>
    );
};

const styles = createStyles(() => ({
    card: {
        paddingHorizontal: spacing.m,
    },
    // Same size as a settings row.
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.m,
        minHeight: 52,
        paddingVertical: 12,
    },
    headerText: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.m,
    },
    headerTextStacked: {
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 2,
    },
    question: {
        flexShrink: 0,
        fontSize: 16,
        lineHeight: 22,
        color: colors.text,
    },
    value: {
        flex: 1,
        textAlign: 'right',
        fontSize: 15,
        color: colors.textSecondary,
    },
    valueStacked: {
        flex: 0,
        textAlign: 'left',
    },
    answer: {
        fontSize: 15,
        lineHeight: 21,
        color: colors.text,
        marginBottom: 4,
    },
    hidden: {
        opacity: 0,
    },
    lines: {
        paddingBottom: spacing.s,
    },
    line: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.m,
        minHeight: 44,
        paddingVertical: 6,
    },
    lineText: {
        flex: 1,
    },
    lineStacked: {
        flexWrap: 'wrap',
        rowGap: 4,
    },
    lineTextFull: {
        flexBasis: '100%',
    },
    lineLabel: {
        fontSize: 13,
        lineHeight: 18,
        color: colors.textSecondary,
    },
    lineValue: {
        fontSize: 15,
        lineHeight: 21,
        color: colors.text,
    },
    change: {
        fontSize: 15,
        fontWeight: '500',
        color: colors.primary,
    },
}));
