/**
 * What a widget shows at a given moment, computed the same way as the native
 * renderer does it (AiWidgetRenderer.kt): days to a date, which phrase is
 * shown today, when a counter or checklist starts over. The in-app preview
 * uses these; the tests pin them so the Kotlin copy has a reference.
 */
import type { CountdownBlock, QuoteBlock, ResetPeriod } from './widgetSchema';

const DAY_MS = 86_400_000;

/**
 * Whether the label already names the unit, in any form ("glasses" in "Glasses
 * of water", "дня" in "осталось дней"): a word sharing all but its last letter
 * with it. Mirrored by AiWidgetRenderer.repeatsUnit.
 */
export const repeatsUnit = (unit: string, label: string): boolean => {
    const u = unit.toLocaleLowerCase().trim();
    if (!u) return true;
    return label.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).some(word => {
        let common = 0;
        while (common < word.length && common < u.length && word[common] === u[common]) common++;
        return common >= Math.max(2, Math.min(word.length, u.length) - 1);
    });
};

/** Words for "day(s)" in the app's languages: a label with one already says the unit. */
const DAY_WORDS = new Set(['day', 'days', 'día', 'días', 'dia', 'dias', 'jour', 'jours', 'tag', 'tage', 'tagen', 'день', 'дня', 'дней', 'дн', 'днях', 'дню']);
const DAY_PARTS = ['天', '日', 'أيام', 'يوم', 'दिन'];
const namesDays = (label: string): boolean => {
    const lower = label.toLocaleLowerCase();
    return lower.split(/[^\p{L}\p{N}]+/u).some(word => DAY_WORDS.has(word)) || DAY_PARTS.some(part => lower.includes(part));
};

/** The writing system of the first letter ("latin", "cyrillic", "cjk"…), to keep a caption in one language. */
const SCRIPTS: [string, RegExp][] = [
    ['latin', /\p{Script=Latin}/u], ['cyrillic', /\p{Script=Cyrillic}/u], ['arabic', /\p{Script=Arabic}/u],
    ['devanagari', /\p{Script=Devanagari}/u], ['cjk', /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u],
];
export const scriptOf = (text: string): string | null => {
    for (const char of text) {
        if (!/\p{L}/u.test(char)) continue;
        return SCRIPTS.find(([, pattern]) => pattern.test(char))?.[0] ?? 'other';
    }
    return null;
};

/**
 * "days · until New Year", or the label alone when it names the unit itself
 * in any language, or is written in another language than the unit ("194 ·
 * days until vacation", not "194 дня · days until vacation"). `days`: the unit
 * is a count of days. Mirrored by AiWidgetRenderer.countdownCaption.
 */
export const countdownCaption = (unit: string, label: string, days = false): string => {
    if (!label) return unit;
    if (repeatsUnit(unit, label) || (days && namesDays(label))) return label;
    const unitScript = scriptOf(unit);
    const labelScript = scriptOf(label);
    return unitScript && labelScript && unitScript !== labelScript ? label : `${unit} · ${label}`;
};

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
