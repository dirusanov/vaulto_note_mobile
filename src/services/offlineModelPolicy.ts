import type { DeviceCapabilities } from './DeviceCapabilities';

export type SpeechModelKey = 'tiny' | 'base' | 'small' | 'turbo';
export type SpeechPlatform = 'ios' | 'android';

/**
 * Speech models offered on each platform, best first. whisper.rn runs on the GPU
 * (Metal) only on iOS; Android decodes on the CPU, where Turbo took ~4 minutes per
 * minute of audio even on a desktop CPU (scripts/stt-eval, 2026-12-15), so Android
 * tops out at Small. Small q5 halves Base's errors in Russian for 40 MB more;
 * Tiny is kept for low-memory Android phones only.
 */
export const speechModelLineup = (platform: SpeechPlatform, capabilities?: DeviceCapabilities): SpeechModelKey[] => {
    if (platform === 'ios') return ['turbo', 'small', 'base'];
    // A flagship may still pick Turbo by hand: it is marked heavy ("may be slow")
    // and never chosen automatically until it is measured on such a phone.
    return capabilities && isAndroidFlagship(capabilities) ? ['turbo', 'small', 'base'] : ['small', 'base', 'tiny'];
};

/** 8 GB of memory and 8 cores: room for Turbo next to the app, and the fastest CPUs. */
export const isAndroidFlagship = ({ totalMemoryBytes, cpuCount, isLowRamDevice }: DeviceCapabilities): boolean =>
    !isLowRamDevice && totalMemoryBytes >= 7.5e9 && cpuCount >= 8;

// RAM is a capacity check, not a speed benchmark. Keep automatic downloads
// modest when the device is unknown or has little room for the app and OS.
export const recommendSpeechModel = (
    { totalMemoryBytes, isLowRamDevice }: DeviceCapabilities,
    platform: SpeechPlatform = 'android',
): SpeechModelKey => {
    if (platform === 'ios') {
        if (totalMemoryBytes > 0 && totalMemoryBytes < 2.4e9) return 'base';
        if (!totalMemoryBytes || totalMemoryBytes < 3.6e9) return 'small';
        return 'turbo';
    }
    if (isLowRamDevice || (totalMemoryBytes > 0 && totalMemoryBytes < 2.4e9)) return 'tiny';
    if (!totalMemoryBytes || totalMemoryBytes < 3.6e9) return 'base';
    return 'small';
};

/** Small devices still get offline speech; a language model is an explicit opt-in. */
export const recommendOfflineAI = ({ totalMemoryBytes, isLowRamDevice }: DeviceCapabilities): boolean =>
    !isLowRamDevice && totalMemoryBytes >= 3.2e9;

/** Leave room for Android and the editor before loading even the smallest LLM. */
export const hasLocalAIMemoryBudget = ({ totalMemoryBytes, isLowRamDevice }: DeviceCapabilities, modelBytes = 0): boolean =>
    !isLowRamDevice && (!totalMemoryBytes || totalMemoryBytes >= Math.max(2.4e9, modelBytes * 1.5 + 1.3e9));
