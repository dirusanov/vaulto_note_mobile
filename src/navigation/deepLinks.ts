import { StackActions, createNavigationContainerRef } from '@react-navigation/native';
import i18n from 'i18next';
import type { RootStackParamList } from './types';
import { deepLinkStackAction } from './deepLinkTarget';

/**
 * Deep links from outside the app: the home-screen widget, the Quick Settings
 * tile and notification taps all open `vaultonote://<path>`.
 *   record      start a voice recording on the notes list
 *   new         open a new empty note
 *   ink         open a new note on a blank drawing (launcher shortcut)
 *   ask         open the notes chat
 *   digest      open the chat with the weekly summary question
 *   note/<id>   open a note (task reminders)
 *   home        the notes list
 * Widgets built in the app (src/widgets) add parameters:
 *   record?tag=x  record into #x      new?tag=x  a new note with #x
 *   ask?q=…       ask this question   tag/<x>    the list filtered by #x
 *   widgets       the widget builder  widgets/bind/<appWidgetId>  pick what a placed widget shows
 */
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

let pendingUrl: string | null = null;

export type DeepLinkAction =
    | { screen: 'NotesList'; params?: RootStackParamList['NotesList'] }
    | { screen: 'NoteEdit'; params: RootStackParamList['NoteEdit'] }
    | { screen: 'AskNotes'; params?: RootStackParamList['AskNotes'] }
    | { screen: 'Widgets'; params?: RootStackParamList['Widgets'] };

const safeDecode = (value: string) => {
    try {
        return decodeURIComponent(value.replace(/\+/g, ' '));
    } catch {
        return value;
    }
};

const queryParams = (query: string | undefined): Record<string, string> => {
    const params: Record<string, string> = {};
    for (const part of (query ?? '').split('&')) {
        const [key, ...value] = part.split('=');
        if (key) params[safeDecode(key)] = safeDecode(value.join('='));
    }
    return params;
};

/** A #tag from a link: letters, digits, _ and - only, as in the notes. */
const cleanTag = (value: string | undefined): string | undefined => {
    const tag = (value ?? '').trim().replace(/^#+/, '');
    return /^[\p{L}\p{N}_][\p{L}\p{N}_-]{0,39}$/u.test(tag) ? tag.toLowerCase() : undefined;
};

export const parseDeepLink = (url: string, now: number = Date.now()): DeepLinkAction | null => {
    const match = url.match(/^vaultonote:\/\/+([^?#]*)(?:\?([^#]*))?/i);
    if (!match) return null;
    const [head, ...rest] = match[1].split('/').filter(Boolean);
    const query = queryParams(match[2]);
    const tag = cleanTag(query.tag);
    switch ((head || 'home').toLowerCase()) {
        case 'record':
            return { screen: 'NotesList', params: { startRecordingAt: now, ...(tag ? { recordTag: tag } : {}) } };
        case 'new':
            return { screen: 'NoteEdit', params: tag ? { initialTag: tag } : {} };
        case 'ink':
            return { screen: 'NoteEdit', params: { initialDrawing: true } };
        case 'ask': {
            const question = (query.q ?? '').trim().slice(0, 500);
            return question ? { screen: 'AskNotes', params: { question } } : { screen: 'AskNotes' };
        }
        case 'tag': {
            const filter = cleanTag(safeDecode(rest[0] ?? ''));
            return filter ? { screen: 'NotesList', params: { filterTag: filter, filterTagAt: now } } : { screen: 'NotesList' };
        }
        case 'widgets': {
            const appWidgetId = rest[0] === 'bind' && /^\d{1,10}$/.test(rest[1] ?? '') ? Number(rest[1]) : undefined;
            return { screen: 'Widgets', params: appWidgetId !== undefined ? { bindAppWidgetId: appWidgetId } : undefined };
        }
        case 'digest':
            return { screen: 'AskNotes', params: { question: i18n.t('digest.question', 'What happened in my notes this week? Summarise the main points and the open tasks.'), recentDays: 7 } };
        case 'shortcut':
            return rest.length === 1 && /^[a-zA-Z0-9_-]+$/.test(rest[0])
                ? { screen: 'NotesList', params: { shortcutNoteId: rest[0] } }
                : null;
        case 'note':
            return rest[0] ? { screen: 'NoteEdit', params: { noteId: decodeURIComponent(rest[0]) } } : null;
        case 'home':
            return { screen: 'NotesList' };
        default:
            return null;
    }
};

const run = (action: DeepLinkAction) => {
    // A note link opens its own screen: `navigate` would reuse the note that is open.
    // A handwritten note is always a new one, even over an identical blank one.
    if ((action.screen === 'NoteEdit' && action.params.initialDrawing)
        || deepLinkStackAction({ name: action.screen, params: action.params }, navigationRef.getCurrentRoute()) === 'push') {
        navigationRef.dispatch(StackActions.push(action.screen, action.params));
        return;
    }
    // `navigate` with a new param object re-triggers screens that are already open.
    (navigationRef.navigate as any)(action.screen, action.params);
};

export const handleDeepLink = (url: string | null | undefined) => {
    if (!url) return;
    const action = parseDeepLink(url);
    if (!action) return;
    if (!navigationRef.isReady()) {
        pendingUrl = url;
        return;
    }
    run(action);
};

/** Called once the navigator is mounted: replays a link that arrived earlier. */
export const flushPendingDeepLink = () => {
    const url = pendingUrl;
    pendingUrl = null;
    if (url) handleDeepLink(url);
};
