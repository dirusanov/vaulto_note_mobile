import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { colors } from '../theme/colors';
import { createStyles } from '../theme/createStyles';
import { AudioService } from '../services/AudioService';
import { transcribeAudio } from '../services/TranscriptionService';
import type { InkTurn } from './useInkAssistant';

type Props = {
    turns: InkTurn[];
    busy: boolean;
    /** The request is about the lasso selection (else about what is on screen). */
    hasSelection: boolean;
    /** The microphone is taken (a recording runs in the drawing). */
    micBusy: boolean;
    /** Room taken by the keyboard at the bottom of the canvas area. */
    keyboardInset: number;
    onAsk: (text: string) => void;
    onCancel: () => void;
    onClose: () => void;
    canTakeBack: (turnId: number) => boolean;
    onTakeBack: (turnId: number) => void;
};

type MicState = 'idle' | 'recording' | 'transcribing';

/**
 * The drawing assistant: one panel at the bottom of the canvas, the page stays
 * in view above it. Say or type anything; ready-made requests for a start.
 */
export const InkAssistantSheet: React.FC<Props> = ({
    turns, busy, hasSelection, micBusy, keyboardInset, onAsk, onCancel, onClose, canTakeBack, onTakeBack,
}) => {
    const { t } = useTranslation();
    const [text, setText] = useState('');
    const [mic, setMic] = useState<MicState>('idle');
    const [level, setLevel] = useState(0);
    const scrollRef = useRef<ScrollView>(null);
    const micRef = useRef<MicState>('idle');
    micRef.current = mic;

    const suggestions = hasSelection
        ? [
            t('drawing.ai.suggest.explain', 'Explain this'),
            t('drawing.ai.suggest.solve', 'Solve it'),
            t('drawing.ai.suggest.fix', 'Check for mistakes'),
            t('drawing.ai.suggest.neat', 'Make it neat'),
            t('drawing.ai.suggest.translate', 'Translate to English'),
        ]
        : [
            t('drawing.ai.suggest.notes', 'Take notes from this page'),
            t('drawing.ai.suggest.fix', 'Check for mistakes'),
            t('drawing.ai.suggest.tasks', 'Make a task list'),
            t('drawing.ai.suggest.finish', 'Finish the drawing'),
            t('drawing.ai.suggest.read', 'Type out what is written'),
        ];

    const send = useCallback((value: string) => {
        const request = value.trim();
        if (!request || busy) return;
        setText('');
        onAsk(request);
    }, [busy, onAsk]);

    useEffect(() => {
        const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
        return () => clearTimeout(timer);
    }, [turns.length, busy]);

    // A recording still running when the panel goes away is stopped and dropped.
    useEffect(() => () => {
        if (micRef.current === 'recording') {
            void AudioService.stopRecording().catch(() => undefined);
        }
    }, []);

    const startMic = async () => {
        if (micBusy || busy) return;
        Keyboard.dismiss();
        try {
            setMic('recording');
            await AudioService.startRecording((value) => setLevel(value));
        } catch (error) {
            console.warn('[InkAI] mic failed', error);
            setMic('idle');
        }
    };

    const stopMic = async () => {
        if (micRef.current !== 'recording') return;
        setMic('transcribing');
        try {
            const recording = await AudioService.stopRecording();
            if (!recording || recording.duration < 0.4) {
                setMic('idle');
                return;
            }
            const result = await transcribeAudio(recording.uri);
            setMic('idle');
            const heard = (result.text || '').trim();
            if (result.success && heard) {
                send(heard);
            }
        } catch (error) {
            console.warn('[InkAI] transcription failed', error);
            setMic('idle');
        }
    };

    const recording = mic === 'recording';
    const scopeLabel = hasSelection
        ? t('drawing.ai.scopeSelection', 'About the selection')
        : t('drawing.ai.scopeView', 'About what is on screen');

    return (
        <View style={[styles.sheet, { backgroundColor: colors.surface ?? colors.background, borderColor: colors.border, bottom: keyboardInset }]}>
            <View style={styles.header}>
                <MaterialCommunityIcons name="creation" size={18} color={colors.primary} />
                <Text style={[styles.scope, { color: colors.textSecondary }]} numberOfLines={1}>{scopeLabel}</Text>
                <TouchableOpacity onPress={onClose} style={styles.iconButton} accessibilityRole="button" accessibilityLabel={t('a11y.close', 'Close')}>
                    <MaterialCommunityIcons name="close" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
            </View>

            <ScrollView ref={scrollRef} style={styles.turns} contentContainerStyle={styles.turnsContent} keyboardShouldPersistTaps="handled">
                {turns.length === 0 && !busy && (
                    <View style={styles.chips}>
                        {suggestions.map((label) => (
                            <TouchableOpacity
                                key={label}
                                onPress={() => send(label)}
                                style={[styles.chip, { borderColor: colors.border }]}
                                accessibilityRole="button"
                            >
                                <Text style={[styles.chipText, { color: colors.text }]}>{label}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                )}
                {turns.map((turn) => (
                    <View
                        key={turn.id}
                        style={[
                            styles.bubble,
                            turn.role === 'user'
                                ? [styles.userBubble, { backgroundColor: colors.primary }]
                                : { backgroundColor: colors.backgroundSecondary },
                        ]}
                    >
                        <Text
                            selectable
                            style={[styles.bubbleText, { color: turn.role === 'user' ? colors.onPrimary : turn.error ? colors.error : colors.text }]}
                        >
                            {turn.text}
                        </Text>
                        {turn.noteText ? (
                            <View style={[styles.noteBox, { borderColor: colors.border }]}>
                                <Text style={[styles.noteLabel, { color: colors.textSecondary }]}>
                                    {t('drawing.ai.addedToNote', 'Added to the note')}
                                </Text>
                                <Text selectable style={[styles.noteText, { color: colors.text }]} numberOfLines={12}>{turn.noteText}</Text>
                            </View>
                        ) : null}
                        {turn.changedPage && canTakeBack(turn.id) ? (
                            <TouchableOpacity onPress={() => onTakeBack(turn.id)} style={styles.takeBack} accessibilityRole="button">
                                <MaterialCommunityIcons name="undo" size={16} color={colors.primary} />
                                <Text style={[styles.takeBackText, { color: colors.primary }]}>{t('drawing.ai.undo', 'Undo on the page')}</Text>
                            </TouchableOpacity>
                        ) : null}
                    </View>
                ))}
                {busy && (
                    <View style={[styles.bubble, styles.thinking, { backgroundColor: colors.backgroundSecondary }]}>
                        <ActivityIndicator size="small" color={colors.primary} />
                        <Text style={[styles.bubbleText, { color: colors.textSecondary }]}>{t('drawing.ai.thinking', 'Looking at the page…')}</Text>
                        <TouchableOpacity onPress={onCancel} style={styles.iconButton} accessibilityRole="button" accessibilityLabel={t('common.cancel', 'Cancel')}>
                            <MaterialCommunityIcons name="close-circle-outline" size={18} color={colors.textSecondary} />
                        </TouchableOpacity>
                    </View>
                )}
            </ScrollView>

            <View style={[styles.inputRow, { borderColor: colors.border }]}>
                {recording ? (
                    <View style={styles.listening}>
                        <View style={[styles.levelDot, { backgroundColor: colors.error, transform: [{ scale: 0.8 + Math.min(1, Math.max(0, level)) * 0.8 }] }]} />
                        <Text style={[styles.listeningText, { color: colors.text }]}>{t('drawing.ai.listening', 'Listening… tap to send')}</Text>
                    </View>
                ) : mic === 'transcribing' ? (
                    <View style={styles.listening}>
                        <ActivityIndicator size="small" color={colors.primary} />
                        <Text style={[styles.listeningText, { color: colors.textSecondary }]}>{t('drawing.ai.hearing', 'Getting your words…')}</Text>
                    </View>
                ) : (
                    <TextInput
                        value={text}
                        onChangeText={setText}
                        placeholder={t('drawing.ai.placeholder', 'Ask anything about the page')}
                        placeholderTextColor={colors.textMuted}
                        style={[styles.input, { color: colors.text }]}
                        multiline
                        maxLength={2000}
                        returnKeyType="send"
                        blurOnSubmit
                        onSubmitEditing={() => send(text)}
                        editable={!busy}
                    />
                )}
                {text.trim() && !recording ? (
                    <TouchableOpacity
                        onPress={() => send(text)}
                        disabled={busy}
                        style={[styles.roundButton, { backgroundColor: colors.primary }, busy && styles.dim]}
                        accessibilityRole="button"
                        accessibilityLabel={t('drawing.ai.send', 'Send')}
                    >
                        <MaterialCommunityIcons name="arrow-up" size={20} color={colors.onPrimary} />
                    </TouchableOpacity>
                ) : (
                    <TouchableOpacity
                        onPress={recording ? stopMic : startMic}
                        disabled={(micBusy || busy || mic === 'transcribing') && !recording}
                        style={[
                            styles.roundButton,
                            { backgroundColor: recording ? colors.error : colors.primary },
                            (micBusy || busy || mic === 'transcribing') && !recording && styles.dim,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={recording ? t('drawing.ai.send', 'Send') : t('drawing.ai.speak', 'Say it')}
                    >
                        <MaterialCommunityIcons name={recording ? 'arrow-up' : 'microphone'} size={20} color={colors.onPrimary} />
                    </TouchableOpacity>
                )}
            </View>
        </View>
    );
};

const styles = createStyles(() => ({
    sheet: {
        position: 'absolute',
        left: 8,
        right: 8,
        maxHeight: '55%',
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        paddingTop: 6,
        paddingBottom: 8,
        paddingHorizontal: 10,
        elevation: 8,
        shadowColor: '#000',
        shadowOpacity: 0.15,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        alignSelf: 'center',
        maxWidth: 720,
    },
    header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 4 },
    scope: { flex: 1, fontSize: 13 },
    iconButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
    turns: { flexGrow: 0 },
    turnsContent: { paddingVertical: 4, gap: 6 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
    chipText: { fontSize: 14 },
    bubble: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, maxWidth: '92%', alignSelf: 'flex-start' },
    userBubble: { alignSelf: 'flex-end' },
    bubbleText: { fontSize: 15, lineHeight: 21 },
    thinking: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    noteBox: { marginTop: 6, borderLeftWidth: 3, paddingLeft: 8 },
    noteLabel: { fontSize: 12, marginBottom: 2 },
    noteText: { fontSize: 14, lineHeight: 19 },
    takeBack: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 },
    takeBackText: { fontSize: 14, fontWeight: '600' },
    inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingTop: 6 },
    input: {
        flex: 1,
        fontSize: 16,
        maxHeight: 110,
        minHeight: 40,
        paddingHorizontal: 4,
        paddingVertical: Platform.OS === 'ios' ? 10 : 6,
    },
    listening: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40, paddingHorizontal: 4 },
    levelDot: { width: 10, height: 10, borderRadius: 5 },
    listeningText: { fontSize: 15 },
    roundButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
    dim: { opacity: 0.4 },
}));
