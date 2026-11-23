// Pure helpers for the theme chosen in Settings (no React Native imports, so
// they can be unit tested in Node).

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedScheme = 'light' | 'dark';

export const isThemePreference = (value: unknown): value is ThemePreference =>
    value === 'system' || value === 'light' || value === 'dark';

/** The scheme the app paints: the user's choice, or the system's for "System". */
export const resolveScheme = (
    preference: ThemePreference,
    systemScheme: string | null | undefined,
): ResolvedScheme => (preference === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : preference);

/**
 * What `Appearance.setColorScheme` expects: "System" must hand the decision
 * back to the OS ('unspecified'), not pin the scheme that happens to be current.
 */
export const appearanceSchemeFor = (preference: ThemePreference): 'light' | 'dark' | 'unspecified' =>
    (preference === 'system' ? 'unspecified' : preference);
