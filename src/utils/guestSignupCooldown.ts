/**
 * The server limits new guest sessions per network (POST /auth/anonymous ->
 * 429 `guest_signups_limited`). Until this pause the app used to ask again on
 * every return to the front (each "Share" to it), using up the network's
 * allowance and never getting in. After a 429 it now waits (Retry-After when the
 * server sends one, else an hour) before the next guest attempt, across
 * restarts. Everything local (notes, on-device speech) works meanwhile; signing
 * in is not affected.
 * Pure: tested under node.
 */

export const GUEST_SIGNUP_COOLDOWN_MS = 60 * 60 * 1000;
/** A longer Retry-After (or a clock moved back) is not trusted beyond this. */
export const GUEST_SIGNUP_COOLDOWN_MAX_MS = 24 * 60 * 60 * 1000;
export const GUEST_SIGNUPS_COOLING_DOWN = 'guest_signups_cooling_down';

type HttpError = {
    response?: { status?: unknown; headers?: unknown };
} | null | undefined;

const headerValue = (headers: unknown, name: string): unknown => {
    if (!headers || typeof headers !== 'object') return undefined;
    const h = headers as { get?: (key: string) => unknown } & Record<string, unknown>;
    if (typeof h.get === 'function') {
        const value = h.get(name);
        if (value !== undefined && value !== null) return value;
    }
    const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? h[key] : undefined;
};

/** Retry-After in ms from `now`: delta-seconds or an HTTP date; null if absent or unreadable. */
export const retryAfterMs = (value: unknown, now: number): number | null => {
    if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value * 1000 : null;
    if (typeof value !== 'string' || !value.trim()) return null;
    const text = value.trim();
    if (/^\d+$/.test(text)) return Number(text) * 1000;
    const at = Date.parse(text);
    return Number.isFinite(at) ? Math.max(0, at - now) : null;
};

/**
 * When the next guest attempt may go out after `error`, or null when the error
 * is not a refusal of new guests (offline, a server hiccup: retry as before).
 */
export const guestSignupCooldownUntil = (error: unknown, now: number): number | null => {
    const response = (error as HttpError)?.response;
    if (!response || response.status !== 429) return null;
    const asked = retryAfterMs(headerValue(response.headers, 'retry-after'), now);
    const wait = asked === null ? GUEST_SIGNUP_COOLDOWN_MS : Math.min(Math.max(asked, 60 * 1000), GUEST_SIGNUP_COOLDOWN_MAX_MS);
    return now + wait;
};

/** Whether a stored pause (ms since epoch, as text or number) still holds at `now`. */
export const isGuestSignupCoolingDown = (stored: unknown, now: number): boolean => {
    const until = typeof stored === 'string' ? Number(stored) : stored;
    if (typeof until !== 'number' || !Number.isFinite(until)) return false;
    return until > now && until - now <= GUEST_SIGNUP_COOLDOWN_MAX_MS;
};

/**
 * Thrown instead of asking the server during the pause. Shaped like the 429 it
 * stands for, so callers treat it as a refusal, not as a network error to retry.
 */
export class GuestSignupsCoolingDownError extends Error {
    readonly response = { status: 429, data: { reason: GUEST_SIGNUPS_COOLING_DOWN } };

    constructor() {
        super(GUEST_SIGNUPS_COOLING_DOWN);
        this.name = 'GuestSignupsCoolingDownError';
    }
}
