/**
 * How a deep link reaches its screen. Pure, so it can be unit-tested.
 *
 * `navigate` reuses a route with the same name that is already in the stack:
 * it pops everything above it and swaps its params in place. For the notes
 * list or the chat that is what we want. For a note it is not: "new note"
 * from the widget or a launcher shortcut, or a reminder for another note,
 * would land in the note that is already open, without that note being
 * saved and left, and a draft just created there even stays on screen.
 * So a note link opens a fresh screen on top, unless that very note (or the
 * same untouched new note) is already in front.
 */
export type DeepLinkRoute = { name: string; params?: object | undefined };

const definedEntries = (params: object | undefined) =>
    Object.entries(params ?? {}).filter(([, value]) => value !== undefined);

const sameParams = (a: object | undefined, b: object | undefined) => {
    const left = definedEntries(a);
    const right = new Map(definedEntries(b));
    return left.length === right.size && left.every(([key, value]) => right.get(key) === value);
};

export const deepLinkStackAction = (
    target: DeepLinkRoute,
    focused: DeepLinkRoute | undefined,
): 'push' | 'navigate' => {
    if (target.name !== 'NoteEdit') return 'navigate';
    if (!focused || focused.name !== 'NoteEdit') return 'push';
    const targetId = (target.params as { noteId?: string } | undefined)?.noteId;
    const focusedId = (focused.params as { noteId?: string } | undefined)?.noteId;
    if (targetId) return targetId === focusedId ? 'navigate' : 'push';
    // A new note: only an identical new note that is still blank (no id yet) is reused.
    return !focusedId && sameParams(target.params, focused.params) ? 'navigate' : 'push';
};

// ─── parameters of widget links (vaultonote://record?tag=…, tag/<tag>) ───

export const safeDecode = (value: string) => {
    try {
        return decodeURIComponent(value.replace(/\+/g, ' '));
    } catch {
        return value;
    }
};

export const queryParams = (query: string | undefined): Record<string, string> => {
    const params: Record<string, string> = {};
    for (const part of (query ?? '').split('&')) {
        const [key, ...value] = part.split('=');
        if (key) params[safeDecode(key)] = safeDecode(value.join('='));
    }
    return params;
};

/** A #tag from a link: letters, digits, _ and - only, as in the notes. */
export const cleanTag = (value: string | undefined): string | undefined => {
    const tag = (value ?? '').trim().replace(/^#+/, '');
    return /^[\p{L}\p{N}_][\p{L}\p{N}_-]{0,39}$/u.test(tag) ? tag.toLowerCase() : undefined;
};
