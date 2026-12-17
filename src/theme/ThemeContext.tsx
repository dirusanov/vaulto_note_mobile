import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance, NativeModules, Platform, Settings, useColorScheme, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { ColorScheme, colors, getColorScheme, setColorScheme } from './colors';
import { appearanceSchemeFor, isThemePreference, resolveScheme, ThemePreference } from './themePreference';

export type { ThemePreference } from './themePreference';

const THEME_PREFERENCE_KEY = 'vaulto_theme_preference';

/**
 * Hands the choice to native code. The splash screen and window background
 * are drawn before any JS runs, so they can only follow the app theme on the
 * next cold start if native code can read it (Android: SharedPreferences and
 * UiModeManager, see ThemePreferenceModule; iOS: NSUserDefaults, read in
 * SceneDelegate). It also switches native UI (dialogs, pickers) right away.
 */
const syncNativeTheme = (preference: ThemePreference) => {
    try {
        if (Platform.OS === 'android') {
            NativeModules.ThemePreference?.setPreference(preference);
        } else if (Platform.OS === 'ios') {
            Settings.set({ [THEME_PREFERENCE_KEY]: preference });
            Appearance.setColorScheme(appearanceSchemeFor(preference));
        }
    } catch {
        // Only the splash colour depends on it; the app itself still themes.
    }
};

type ThemeContextValue = {
    scheme: ColorScheme;
    preference: ThemePreference;
    setPreference: (preference: ThemePreference) => void;
};

const ThemeContext = createContext<ThemeContextValue>({
    scheme: 'light',
    preference: 'system',
    setPreference: () => undefined,
});

export const useTheme = () => useContext(ThemeContext);

/**
 * Resolves the theme from the user's choice and the system setting, switches
 * the palette before its children render, and remounts them when the scheme
 * changes so every memoized component and cached style picks the new colors
 * up. Navigation keeps its stack across the remount (see RootNavigator).
 */
export const ThemeProvider = ({ children }: { children: React.ReactNode }) => {
    const systemScheme = useColorScheme();
    const [preference, setPreferenceState] = useState<ThemePreference | null>(null);

    useEffect(() => {
        AsyncStorage.getItem(THEME_PREFERENCE_KEY)
            .then((value) => {
                const stored = isThemePreference(value) ? value : 'system';
                setPreferenceState(stored);
                // Also on every start, so a choice made before native code
                // stored it reaches the splash from the next launch on.
                syncNativeTheme(stored);
            })
            .catch(() => setPreferenceState('system'));
    }, []);

    const setPreference = useCallback((next: ThemePreference) => {
        setPreferenceState(next);
        AsyncStorage.setItem(THEME_PREFERENCE_KEY, next).catch(() => undefined);
        syncNativeTheme(next);
    }, []);

    const effectivePreference = preference ?? 'system';
    const scheme: ColorScheme = resolveScheme(effectivePreference, systemScheme);

    // Must happen during render, before children read `colors`.
    if (getColorScheme() !== scheme) {
        setColorScheme(scheme);
    }

    // Android keeps the navigation bar's look from when the activity was
    // created; a theme switch (in Settings or the system's) has to restyle it.
    useEffect(() => {
        if (Platform.OS !== 'android' || preference === null) return;
        try {
            const setNavigationBarScheme = NativeModules.ThemePreference?.setNavigationBarScheme;
            if (typeof setNavigationBarScheme !== 'function') {
                console.warn('[Theme] ThemePreference.setNavigationBarScheme is unavailable');
                return;
            }
            setNavigationBarScheme(scheme);
        } catch {
            // Only the system bar's tint is affected.
        }
    }, [scheme, preference]);

    const value = useMemo(
        () => ({ scheme, preference: effectivePreference, setPreference }),
        [scheme, effectivePreference, setPreference],
    );

    // Hold rendering until the stored choice is known (the splash screen is
    // still up), so a dark-theme user never sees a light first frame.
    if (preference === null) {
        return null;
    }

    return (
        <ThemeContext.Provider value={value}>
            <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
            <View key={scheme} style={{ flex: 1, backgroundColor: colors.background }}>
                {children}
            </View>
        </ThemeContext.Provider>
    );
};
