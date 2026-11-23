import { NativeModules, Platform } from 'react-native';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { setNativePbkdf2 } from './e2ee';

/**
 * Hands e2ee.ts the native PBKDF2 (Android `VaultoKdf`, KdfModule.kt). Imported
 * once at startup; without the module (iOS for now, old dev builds) the JS
 * implementation stays in use.
 */
const kdfModule = NativeModules.VaultoKdf as
    | { pbkdf2Sha256: (passwordHex: string, saltHex: string, iterations: number, dkLen: number) => Promise<string> }
    | undefined;

if (Platform.OS === 'android' && kdfModule?.pbkdf2Sha256) {
    setNativePbkdf2(async (password, salt, iterations, dkLen) =>
        hexToBytes(await kdfModule.pbkdf2Sha256(bytesToHex(password), bytesToHex(salt), iterations, dkLen)));
}
