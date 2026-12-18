/**
 * Google Play Integrity token for a new guest session (Android only).
 *
 * Never throws: without Play services (emulators, Huawei, custom ROMs), an old
 * dev client without the native module, or on a timeout, it returns the error
 * code instead and the server decides what the guest gets.
 */
import { Platform } from 'react-native';
import {
    GuestAttestationFields,
    IntegrityChallenge,
    attestationTimeouts,
    guestRequestHash,
    installIdFromAndroidId,
    integrityErrorCode,
    withTimeout,
} from '../utils/guestIntegrity';

/** Whether this build can ask Google Play for an integrity token. */
export const canAttestGuest = Platform.OS === 'android';

const readInstallId = (): string | undefined => {
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const Application = require('expo-application') as typeof import('expo-application');
        return installIdFromAndroidId(Application.getAndroidId());
    } catch (error) {
        console.warn('[GuestAttestation] Android ID unavailable', error);
        return undefined;
    }
};

type IntegrityModule = typeof import('@expo/app-integrity');
const loadIntegrity = (): IntegrityModule =>
    // Loaded lazily: requiring a missing native module throws, and that must
    // not break app start.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('@expo/app-integrity') as IntegrityModule;

/**
 * The token provider, prepared once per process: the native module keeps it,
 * and a preparation that outlived our wait still finishes in the background,
 * so the next attempt (a retry after a dropped request) finds it ready instead
 * of starting over. A failed preparation is forgotten and tried again next time.
 */
const prepared = new Map<string, Promise<void>>();
const prepareProvider = (cloudProjectNumber: string): Promise<void> => {
    let preparation = prepared.get(cloudProjectNumber);
    if (!preparation) {
        preparation = loadIntegrity().prepareIntegrityTokenProviderAsync(cloudProjectNumber);
        prepared.set(cloudProjectNumber, preparation);
        preparation.catch(() => {
            if (prepared.get(cloudProjectNumber) === preparation) prepared.delete(cloudProjectNumber);
        });
    }
    return preparation;
};

/**
 * Our Cloud project (the one in google-services.json; the gateway names the same
 * number in its 428). Known up front, so the provider can be prepared while the
 * first /auth/anonymous is still on the wire instead of after it.
 */
const APP_CLOUD_PROJECT_NUMBER = '410966204325';

/**
 * Starts preparing the Play Integrity provider for a device that has no guest
 * session yet (first launch, or the network just came back). Never throws.
 */
export const warmUpGuestAttestation = (): void => {
    if (!canAttestGuest) return;
    try {
        prepareProvider(APP_CLOUD_PROJECT_NUMBER).catch((error) => {
            console.warn('[GuestAttestation] Warm-up failed:', integrityErrorCode(error));
        });
    } catch (error) {
        console.warn('[GuestAttestation] Warm-up unavailable:', integrityErrorCode(error));
    }
};

export const attestGuest = async (
    { challenge, cloudProjectNumber, mode }: IntegrityChallenge,
    deviceKey: string,
): Promise<GuestAttestationFields> => {
    const installId = readInstallId();
    const fields: GuestAttestationFields = {
        integrity_capable: true,
        integrity_challenge: challenge,
        install_id: installId,
    };
    if (!canAttestGuest) return { ...fields, integrity_error: 'NOT_ANDROID' };
    if (!cloudProjectNumber) return { ...fields, integrity_error: 'NO_PROJECT_NUMBER' };

    // Short unless the server says the verdict decides the free minutes.
    const { prepareMs, requestMs } = attestationTimeouts(mode);
    try {
        await withTimeout(prepareProvider(cloudProjectNumber), prepareMs, 'prepareIntegrityTokenProvider');
        const token = await withTimeout(
            loadIntegrity().requestIntegrityCheckAsync(guestRequestHash(challenge, deviceKey, installId)),
            requestMs,
            'requestIntegrityCheck',
        );
        if (!token) return { ...fields, integrity_error: 'EMPTY_TOKEN' };
        return { ...fields, integrity_token: token };
    } catch (error) {
        const code = integrityErrorCode(error);
        console.warn('[GuestAttestation] No Play Integrity token:', code);
        // A provider that has gone stale (PROVIDER_INVALID after a long time)
        // is prepared afresh next time.
        if (code === 'PROVIDER_INVALID') prepared.delete(cloudProjectNumber);
        return { ...fields, integrity_error: code };
    }
};
