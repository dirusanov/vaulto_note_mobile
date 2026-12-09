import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { authApi } from '../api/auth';
import { useGoogleOAuth } from '../hooks/useGoogleOAuth';
import { useCompleteSignIn } from '../navigation/useCompleteSignIn';
import { colors } from '../theme/colors';
import { createStyles } from '../theme/createStyles';
import { spacing } from '../theme/spacing';
import { useTheme } from '../theme/ThemeContext';
import { getErrorMessage } from '../utils/errorMessage';
import { appAlert } from './AppAlert';
import { AuthProviderButton } from './AuthProviderButton';
import { GoogleLogo } from './GoogleLogo';

type Provider = 'apple' | 'google';

const signInWithApple = async () => {
    const nonce = Array.from(await Crypto.getRandomBytesAsync(32), byte => byte.toString(16).padStart(2, '0')).join('');
    const credential = await AppleAuthentication.signInAsync({
        nonce,
        requestedScopes: [
            AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
            AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
    });
    if (!credential.authorizationCode) throw new Error('Missing Apple authorization code');
    const fullName = credential.fullName && AppleAuthentication.formatFullName(credential.fullName);
    return authApi.completeAppleLogin(credential.authorizationCode, nonce, fullName || null);
};

export const SocialSignInButtons = ({
    disabled,
    onBusyChange,
}: {
    disabled: boolean;
    onBusyChange: (busy: boolean) => void;
}) => {
    const { t } = useTranslation();
    const { scheme } = useTheme();
    const completeSignIn = useCompleteSignIn();
    const { signInWithGoogle } = useGoogleOAuth();
    const [appleAvailable, setAppleAvailable] = useState(false);
    const active = useRef<Provider | null>(null);
    const [pending, setPending] = useState<Provider | null>(null);

    useEffect(() => {
        if (Platform.OS !== 'ios') return;
        let mounted = true;
        void AppleAuthentication.isAvailableAsync().then(available => {
            if (mounted) setAppleAvailable(available);
        }).catch(() => {});
        return () => { mounted = false; };
    }, []);

    const handleSignIn = async (provider: Provider) => {
        if (active.current || disabled) return;
        active.current = provider;
        setPending(provider);
        onBusyChange(true);
        try {
            const result = await (provider === 'apple' ? signInWithApple() : signInWithGoogle());
            if (result) await completeSignIn(result, provider);
        } catch (error) {
            if (provider === 'apple' && (error as { code?: string } | null)?.code === 'ERR_REQUEST_CANCELED') return;
            const title = t(provider === 'apple' ? 'auth.signInFailed' : 'auth.googleSignInFailed');
            appAlert(title, getErrorMessage(error, title));
        } finally {
            active.current = null;
            setPending(null);
            onBusyChange(false);
        }
    };

    return (
        <>
            {appleAvailable && (
                <View
                    style={[styles.appleContainer, (disabled || pending === 'google') && styles.disabled]}
                    pointerEvents={disabled || pending ? 'none' : 'auto'}
                    accessibilityElementsHidden={disabled || pending !== null}
                >
                    {pending === 'apple' ? (
                        <ActivityIndicator color={colors.text} />
                    ) : (
                        <AppleAuthentication.AppleAuthenticationButton
                            buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                            buttonStyle={scheme === 'dark'
                                ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
                                : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                            cornerRadius={26}
                            style={styles.appleButton}
                            onPress={() => void handleSignIn('apple')}
                        />
                    )}
                </View>
            )}
            <AuthProviderButton
                title="Google"
                icon={<GoogleLogo size={20} />}
                onPress={() => void handleSignIn('google')}
                loading={pending === 'google'}
                disabled={disabled || pending !== null}
            />
        </>
    );
};

const styles = createStyles(() => ({
    appleContainer: {
        height: 52,
        justifyContent: 'center',
        marginTop: spacing.s,
    },
    appleButton: {
        width: '100%',
        height: 52,
    },
    disabled: { opacity: 0.6 },
}));
