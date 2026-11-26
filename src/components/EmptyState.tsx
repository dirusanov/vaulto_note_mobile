import React from 'react';
import { View, Text } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { colors } from '../theme/colors';
import { spacing } from '../theme/spacing';
import { typography } from '../theme/typography';
import { createStyles } from '../theme/createStyles';

interface EmptyStateProps {
    message: string;
    /**
     * 'welcome' introduces the app on an empty list (first launch; the list puts
     * its "tap the mic" hint by the dock); 'search' is a plain "nothing found";
     * 'plain' just shows the message.
     */
    variant?: 'welcome' | 'search' | 'plain';
}

export const EmptyState = ({ message, variant = 'plain' }: EmptyStateProps) => {
    const { t } = useTranslation();

    if (variant === 'search') {
        return (
            <View style={styles.container}>
                <MaterialIcons name="search-off" size={40} color={colors.textTertiary} />
                <Text style={[styles.text, { marginTop: spacing.s }]}>{message}</Text>
            </View>
        );
    }

    if (variant === 'welcome') {
        // The first screen asks for one action, not for reading a feature tour.
        // Processing and privacy are explained where a recording actually starts.
        return (
            <View style={styles.welcome}>
                <Text style={styles.welcomeTitle}>{t('welcome.simpleTitle', 'Record your first thought')}</Text>
                <Text style={styles.welcomeBody}>
                    {t('welcome.simpleBody', 'Get text, tasks and searchable notes. Start with the microphone below.')}
                </Text>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <Text style={styles.text}>{message}</Text>
        </View>
    );
};

const styles = createStyles(() => ({
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: spacing.xl,
    },
    text: {
        ...typography.body,
        color: colors.textSecondary,
        textAlign: 'center',
    },
    welcome: {
        alignSelf: 'center',
        width: '100%',
        maxWidth: 400,
        paddingHorizontal: spacing.l,
        paddingTop: spacing.l,
    },
    welcomeTitle: {
        fontSize: 26,
        lineHeight: 32,
        fontWeight: '700',
        letterSpacing: -0.6,
        color: colors.text,
        marginBottom: spacing.l,
    },
    welcomeBody: {
        maxWidth: 320,
        fontSize: 16,
        lineHeight: 24,
        color: colors.textSecondary,
    },
}));
