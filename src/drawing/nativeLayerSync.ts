/**
 * Sends the drawing's state (tool, paper, pan and zoom) to the native ink layer
 * (InkLiveView) and sends it again until the layer takes it.
 *
 * With the new architecture, JS gets the layer's ref when React commits it, but
 * the native view is mounted later, on the UI thread. A view call made in
 * between (setConfig from the ref callback) fails with "Unable to find the
 * view" and the layer stays as created: disabled. A finger in ink mode is drawn
 * only by that layer, so the canvas then took no strokes at all until some
 * setting changed and the config was sent again. A busy UI thread (a screen
 * pushing in, opened by a link while the app was on the list) made it likely;
 * on a cold start the stored tool prefs arrive a moment later and re-sent it.
 */
export type NativeLayerSync = {
    /** Sends now; on failure retries, unless a newer push came meanwhile. */
    push: () => void;
    /** Drops pending retries (the canvas is going away); a later push starts afresh. */
    cancel: () => void;
};

export type NativeLayerSyncOptions = {
    /** Waits between retries, in ms; one retry per entry. */
    delays?: number[];
    schedule?: (run: () => void, ms: number) => unknown;
    unschedule?: (handle: unknown) => void;
    log?: (message: string) => void;
};

/** About 3 s in all: enough for a busy UI thread to mount the view. */
export const NATIVE_SYNC_DELAYS = [16, 32, 50, 100, 100, 200, 200, 300, 500, 500, 1000];

export const createNativeLayerSync = (
    /** Sends the latest state; null when there is no layer to send to. */
    send: () => Promise<unknown> | null,
    options: NativeLayerSyncOptions = {}
): NativeLayerSync => {
    const delays = options.delays ?? NATIVE_SYNC_DELAYS;
    const schedule = options.schedule ?? ((run: () => void, ms: number) => setTimeout(run, ms));
    const unschedule = options.unschedule ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    const log = options.log ?? (() => undefined);
    let generation = 0;
    let timer: unknown = null;

    const attempt = (own: number, failures: number) => {
        const sent = send();
        if (!sent) {
            return;
        }
        sent.then(
            () => {
                if (failures > 0) {
                    log(`[ink-native] layer configured after ${failures} failed attempt(s)`);
                }
            },
            (error: unknown) => {
                if (own !== generation) {
                    return;
                }
                const message = error instanceof Error ? error.message : String(error);
                if (failures >= delays.length) {
                    log(`[ink-native] layer not configured, gave up after ${failures + 1} attempts: ${message}`);
                    return;
                }
                if (failures === 0) {
                    log(`[ink-native] layer config failed, retrying: ${message}`);
                }
                timer = schedule(() => {
                    timer = null;
                    if (own === generation) {
                        attempt(own, failures + 1);
                    }
                }, delays[failures]);
            }
        );
    };

    return {
        push: () => {
            generation += 1;
            if (timer !== null) {
                unschedule(timer);
                timer = null;
            }
            attempt(generation, 0);
        },
        cancel: () => {
            generation += 1;
            if (timer !== null) {
                unschedule(timer);
                timer = null;
            }
        },
    };
};
