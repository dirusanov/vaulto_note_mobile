/**
 * What a widget shows at a given moment, computed the same way as the native
 * renderer does it (AiWidgetRenderer.kt): days to a date, which phrase is
 * shown today, when a counter or checklist starts over. The in-app preview
 * uses these; the tests pin them so the Kotlin copy has a reference.
 */
import type { CountdownBlock, QuoteBlock, ResetPeriod } from './widgetSchema';

const DAY_MS = 86_400_000;

/** Days since 1970-01-01 of the local calendar date of `date`. */
export const localEpochDay = (date: Date): number =>
    Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);

const epochDayOf = (year: number, month: number, day: number): number =>
    Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** Days to show on a countdown: left until the date, or passed since it. Never negative. */
export const countdownDays = (block: Pick<CountdownBlock, 'date' | 'mode' | 'repeat'>, now: Date): number => {
    const [y, m, d] = block.date.split('-').map(Number);
    const today = localEpochDay(now);
    if (block.mode === 'since') return Math.max(0, today - epochDayOf(y, m, d));
    if (block.repeat === 'yearly') {
        const year = now.getFullYear();
        const dayIn = (yy: number) => (m === 2 && d === 29 && !isLeap(yy) ? 28 : d);
        let target = epochDayOf(year, m, dayIn(year));
        if (target < today) target = epochDayOf(year + 1, m, dayIn(year + 1));
        return target - today;
    }
    return Math.max(0, epochDayOf(y, m, d) - today);
};

/** True when an "until" countdown without repeat is already behind us. */
export const countdownPassed = (block: Pick<CountdownBlock, 'date' | 'mode' | 'repeat'>, now: Date): boolean => {
    if (block.mode !== 'until' || block.repeat === 'yearly') return false;
    const [y, m, d] = block.date.split('-').map(Number);
    return epochDayOf(y, m, d) < localEpochDay(now);
};

/**
 * The period a counter or checklist belongs to. When it changes, the value
 * starts over. Weeks start on Monday.
 */
export const periodKey = (reset: ResetPeriod, now: Date): string => {
    const pad = (n: number) => String(n).padStart(2, '0');
    switch (reset) {
        case 'daily':
            return `d${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        case 'weekly': {
            const day = localEpochDay(now);
            // 1970-01-01 was a Thursday: Monday-based week number.
            return `w${Math.floor((day + 3) / 7)}`;
        }
        case 'monthly':
            return `m${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
        default:
            return '';
    }
};

/** Index of the phrase shown: one per day, or the one the person tapped to. */
export const quoteIndex = (block: Pick<QuoteBlock, 'items' | 'rotate'>, now: Date, tapped = 0): number => {
    const count = block.items.length;
    if (count <= 1) return 0;
    const base = block.rotate === 'daily' ? localEpochDay(now) : tapped;
    return ((base % count) + count) % count;
};

/** Value at the start of a period, applied the same way natively. */
export const counterAfter = (value: number, delta: number): number =>
    Math.max(-1_000_000, Math.min(1_000_000, value + delta));

/** Format a number from a web source: fixed decimals when asked, else as is. */
export const formatWebValue = (value: unknown, decimals?: number): string | null => {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return decimals === undefined ? String(value) : value.toFixed(decimals);
    }
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 40);
    if (typeof value === 'boolean') return String(value);
    return null;
};

/** Reads a dot path (`current.temperature_2m`, `list.0.name`) from parsed JSON. */
export const readJsonPath = (data: unknown, path: string): unknown => {
    let current: unknown = data;
    for (const part of path.split('.')) {
        if (current === null || current === undefined) return undefined;
        if (Array.isArray(current)) {
            if (!/^\d+$/.test(part)) return undefined;
            current = current[Number(part)];
        } else if (typeof current === 'object') {
            current = Object.prototype.hasOwnProperty.call(current, part) ? (current as Record<string, unknown>)[part] : undefined;
        } else {
            return undefined;
        }
    }
    return current;
};
