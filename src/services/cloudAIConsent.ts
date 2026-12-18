import AsyncStorage from '@react-native-async-storage/async-storage';
import i18n from 'i18next';
import { Platform } from 'react-native';
import { appAlert } from '../components/AppAlert';
import { API_URL } from '../utils/env';
import { createCachedLookup } from '../utils/cachedLookup';

const STORAGE_KEY = 'vaulto_cloud_ai_consent_v2';
const PROVIDER_HEADER = 'X-Vaulto-AI-Provider';

type VaultoAIProvider = 'vaulto_local' | 'openai';
let generation = 0;
let queue: Promise<void> = Promise.resolve();
const pending = new Map<string, Promise<void>>();

export class CloudAIConsentRequired extends Error {
    constructor() {
        super(i18n.t('cloudAIConsent.declined', 'Cloud AI permission required.'));
        this.name = 'CloudAIConsentRequired';
    }
}

/** The server could not be asked which AI it uses (offline, timeout, an unknown answer): nothing was sent. */
export class CloudAIProviderUnavailable extends Error {
    constructor() {
        super(i18n.t('cloudAIConsent.unavailable', 'Could not verify the cloud AI provider. Try again later.'));
        this.name = 'CloudAIProviderUnavailable';
    }
}

// Told when a permission is stored (services/pendingTranscriptionRetry: the
// recordings that waited for it go at once, wherever it was given).
const grantedListeners = new Set<() => void>();
export function subscribeCloudAIConsentGranted(listener: () => void): () => void {
    grantedListeners.add(listener);
    return () => { grantedListeners.delete(listener); };
}

/** The key a permission is stored under: the provider, or `custom:<origin>`; null when none can be given. */
function consentKey(customBaseUrl: string | undefined, provider: VaultoAIProvider): string | null {
    if (!customBaseUrl) return provider;
    if (Platform.OS === 'ios') return null;
    let customUrl: URL;
    try {
        customUrl = new URL(customBaseUrl);
    } catch {
        return null;
    }
    if (!['https:', 'http:'].includes(customUrl.protocol) || !customUrl.host || customUrl.username || customUrl.password) return null;
    return `custom:${customUrl.origin.split(/[?#]/, 1)[0]}`;
}

/**
 * Whether a cloud AI permission is stored, read on the phone only (no dialog,
 * no request): for a custom server its own, for Vaulto's either provider (which
 * one the server uses is known only by asking it). False means a request would
 * surely be refused; true still lets the request check the exact provider.
 */
export async function hasStoredCloudAIConsent(customBaseUrl?: string): Promise<boolean> {
    try {
        // Not behind a dialog that waits for an answer: what is stored now.
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        const approved: unknown = stored ? JSON.parse(stored) : [];
        if (!Array.isArray(approved)) return false;
        if (customBaseUrl) {
            const key = consentKey(customBaseUrl, 'vaulto_local');
            return !!key && approved.includes(key);
        }
        return approved.includes('vaulto_local') || approved.includes('openai');
    } catch {
        return false;
    }
}

// Whether the permission question is on screen: the "Transcribing…" pill
// waits behind it instead of counting time the person spends reading it.
let promptOpen = false;
const promptListeners = new Set<(open: boolean) => void>();
const setPromptOpen = (open: boolean) => {
    if (promptOpen === open) return;
    promptOpen = open;
    promptListeners.forEach((listener) => listener(open));
};
export const isCloudAIConsentPromptOpen = () => promptOpen;
export function subscribeCloudAIConsentPrompt(listener: (open: boolean) => void): () => void {
    promptListeners.add(listener);
    return () => {
        promptListeners.delete(listener);
    };
}

function askPermission(message: string): Promise<boolean> {
    const title = i18n.t('cloudAIConsent.title', 'Allow cloud AI?');
    if (Platform.OS === 'web') {
        return Promise.resolve(typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`));
    }
    setPromptOpen(true);
    return new Promise<boolean>(answer => {
        const resolve = (value: boolean) => {
            setPromptOpen(false);
            answer(value);
        };
        appAlert(title, message, [
            { text: i18n.t('cloudAIConsent.cancel', 'Cancel'), style: 'cancel', onPress: () => resolve(false) },
            { text: i18n.t('cloudAIConsent.allow', 'Allow cloud AI'), onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) });
    });
}

export async function requireCloudAIConsent(customBaseUrl?: string, allowPrompt = true, provider: VaultoAIProvider = 'vaulto_local'): Promise<() => void> {
    // Consent for one custom server cannot approve sending data to another.
    const key = consentKey(customBaseUrl, provider);
    if (!key) throw new CloudAIConsentRequired();
    const recipient = customBaseUrl ? key.slice('custom:'.length) : undefined;
    const requestGeneration = generation;
    let consent = allowPrompt ? pending.get(key) : undefined;
    if (!consent) {
        consent = queue.then(async () => {
            if (requestGeneration !== generation) throw new CloudAIConsentRequired();
            const stored = await AsyncStorage.getItem(STORAGE_KEY);
            const approved: string[] = stored ? JSON.parse(stored) : [];
            if (requestGeneration !== generation) throw new CloudAIConsentRequired();
            if (approved.includes(key)) return;
            if (!allowPrompt) throw new CloudAIConsentRequired();

            const message = recipient
                ? i18n.t('cloudAIConsent.custom', {
                    defaultValue: 'Vaulto sends recordings or note text and prompts to {{provider}} when you use its cloud AI features. This lets the provider transcribe audio or process text. You can reset this permission in Settings.',
                    provider: recipient,
                    interpolation: { escapeValue: false },
                })
                : i18n.t(provider === 'openai' ? 'cloudAIConsent.openai' : 'cloudAIConsent.vaulto');
            if (!(await askPermission(message)) || requestGeneration !== generation) {
                throw new CloudAIConsentRequired();
            }
            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify([...approved, key]));
            grantedListeners.forEach((listener) => {
                try { listener(); } catch { /* a listener's failure is not the consent's */ }
            });
        });
        if (allowPrompt) pending.set(key, consent);
        queue = consent.then(() => {}, () => {});
    }
    try {
        await consent;
        const assertCurrent = () => {
            if (requestGeneration !== generation) throw new CloudAIConsentRequired();
        };
        assertCurrent();
        return assertCurrent;
    } finally {
        if (pending.get(key) === consent) pending.delete(key);
    }
}

export function resetCloudAIConsent(): Promise<void> {
    generation += 1;
    pending.clear();
    const reset = queue.then(() => AsyncStorage.removeItem(STORAGE_KEY));
    queue = reset.catch(() => {});
    return reset;
}

const PROVIDER_TIMEOUT_MS = 5000;
// The provider changes only with a server rollout; a request sent with an
// outdated one is refused with 412 before anything is processed (and the
// cache is dropped, see forgetCloudAIProvider).
const PROVIDER_TTL_MS = 10 * 60_000;

const fetchProvider = async (): Promise<VaultoAIProvider> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);
    try {
        const response = await fetch(`${API_URL}/ai/provider`, {
            cache: 'no-store',
            signal: controller.signal,
        });
        const current = response.ok ? (await response.json()).provider : undefined;
        // Either is fine on every platform: the person is asked once per provider, and
        // the OpenAI text names OpenAI as the recipient. The header below ties each
        // request to the provider they agreed to (the server refuses another).
        if (current !== 'vaulto_local' && current !== 'openai') {
            throw new Error('Unrecognized cloud AI provider');
        }
        return current;
    } finally {
        clearTimeout(timeout);
    }
};

const providerLookup = createCachedLookup(fetchProvider, PROVIDER_TTL_MS);

/**
 * Asks the server which AI it uses ahead of time (app start, network back), so
 * the first recording does not wait up to 5 s for it after "Stop". Never throws.
 */
export function prefetchCloudAIProvider(): void {
    providerLookup.prefetch();
}

/** The server refused the provider a request named (412): ask again next time. */
export function forgetCloudAIProvider(): void {
    providerLookup.invalidate();
}

/** Discover the recipient before constructing a request containing user content. */
export async function authorizeVaultoAIRequest(allowPrompt = true): Promise<() => Record<string, string>> {
    let provider: VaultoAIProvider;
    try {
        provider = await providerLookup.get();
    } catch {
        throw new CloudAIProviderUnavailable();
    }

    const assertConsent = await requireCloudAIConsent(undefined, allowPrompt, provider);
    return () => {
        assertConsent();
        return { [PROVIDER_HEADER]: provider };
    };
}
