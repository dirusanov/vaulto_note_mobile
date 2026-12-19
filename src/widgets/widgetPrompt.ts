/**
 * What the AI is told to build a widget. Only the person's description (and
 * the widget being changed) is sent - never note text or tag lists. Pure, so
 * the prompt is unit-tested.
 */
import { DATA_SOURCES, STAT_METRICS, WIDGET_ICONS, type WidgetSchema } from './widgetSchema';

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const WIDGET_INSTRUCTION_LINES = [
    'You design an Android home-screen widget for the Vaulto notes app from the user\'s description.',
    'Reply with ONE JSON object only, no prose. The widget is data drawn by the app; you cannot write code, HTML or scripts.',
    'Schema: {"v":1,"title":string<=40,"size":"small"(2x2)|"medium"(4x2)|"large"(4x4),"background":"auto"|"light"|"dark"|"accent","accent":"#RRGGBB" or blue|green|red|orange|yellow|purple|pink|teal|gray,"blocks":[BLOCK, ...] (an array of 1 to 6 block objects),"compact":[block ids] (optional),"unsupported":string (optional)}',
    'The person can place the same widget in any size (2x1, 2x2, 4x2, 4x4) and resize it; "size" is the one suggested first. Smaller sizes show fewer blocks: put the most important block first. With several blocks, give them ids and list in "compact" what a small widget keeps, most important first: a 2x1 widget shows only the first (one number, the next item or the main button), a 2x2 about 4 rows.',
    'Example for "days until my vacation on 1 July": {"v":1,"title":"Vacation","size":"small","background":"accent","accent":"teal","blocks":[{"type":"countdown","date":"2027-07-01","mode":"until","repeat":"none","label":"until vacation"}]}',
    'BLOCK is one of (each may have "id": short lowercase id):',
    '- {"type":"header","text":string}',
    '- {"type":"text","text":string<=160,"size":"s"|"m"|"l","align":"start"|"center"}',
    '- {"type":"clock","show":"time"|"date"|"time_date"} - live clock and date',
    '- {"type":"countdown","date":"YYYY-MM-DD","mode":"until"|"since","repeat":"none"|"yearly","label":string} - days until an event, or days since (e.g. "days without smoking"); yearly for birthdays and holidays',
    '- {"type":"counter","label":string,"step":1,"goal":number (optional),"unit":string (optional),"reset":"never"|"daily"|"weekly"|"monthly"} - habit tracker; it has its own +, - and reset buttons on the widget, do not add other buttons for it (glasses of water, push-ups)',
    '- {"type":"checklist","title":string (optional),"items":[<=8 short strings],"reset":"never"|"daily"|"weekly"|"monthly"} - the widget\'s own checklist, ticked on the home screen',
    '- {"type":"quote","items":[<=30 strings],"rotate":"daily"|"tap"} - phrases, quotes, affirmations, words to learn; write the items yourself when asked for a topic',
    `- {"type":"buttons","buttons":[<=4 {"label":string<=24,"icon":${WIDGET_ICONS.map(icon => `"${icon}"`).join('|')},"action":ACTION}]}`,
    '- {"type":"notes","tag":string (optional),"pinned":boolean,"voice":boolean,"limit":1..6} - titles of the user\'s recent Vaulto notes: by #tag, only pinned, or only voice recordings (voice:true)',
    '- {"type":"tasks","tag":string (optional),"due":"any"|"today"|"overdue"|"week","limit":1..6} - open checklist tasks from the user\'s notes, ticked done on the widget',
    '- {"type":"agenda","range":"today"|"tomorrow"|"week","tasks":true,"events":true,"limit":1..6} - the plan: tasks with dates from notes and meetings from the phone calendar in one list by time ("plan for the day", "my week")',
    '- {"type":"events","range":"next"|"today"|"tomorrow"|"week","limit":1..6,"record":true} - meetings from the phone calendar; "next" shows the next meeting "in 25 min"; record:true adds a button to record it as a meeting note',
    '- {"type":"meetings","limit":1..6,"actions":true} - recent meeting notes and the open action items of the latest one ("what did we discuss at the last meeting")',
    `- {"type":"stat","metric":${STAT_METRICS.map(metric => `"${metric}"`).join('|')},"label":string} - a number from the user's notes`,
    '- {"type":"data","source":"weather","lat":number,"lon":number,"place":string,"units":"metric"|"imperial","label":string} - current weather with today\'s min/max (use the city\'s real coordinates)',
    '- {"type":"data","source":"fx","base":"USD","symbols":["EUR","RUB"] (1-3 ISO codes),"label":string} - exchange rates',
    '- {"type":"data","source":"crypto","ids":["bitcoin","ethereum"] (1-3 CoinGecko ids),"vs":"usd","label":string} - crypto prices with the 24h change',
    '- {"type":"data","source":"news","url":"https://... RSS or Atom feed","limit":1..5,"label":string} - latest headlines of a feed; only feeds you are sure exist',
    'Data blocks are refreshed by the Vaulto server about every 30 minutes (that is normal, do not mention it); no other live data (stocks with keys, sports scores, traffic) is available.',
    'ACTION: {"kind":"record","tag":string optional} voice note | {"kind":"new","tag":optional} new note | {"kind":"ask","question":optional} ask about notes | {"kind":"digest"} AI summary of today\'s notes and tasks | {"kind":"tag","tag":string} open notes with a tag | {"kind":"url","url":"https://..."} | {"kind":"app","package":"com.example.app"} open an installed app by its Android package name.',
    'Rules: write every text (title, labels, items, "unsupported") in the app language given below, even when the description is in another language. Tags without "#", lowercase. Keep it small: a 2x2 widget fits about 4 rows, 4x2 about 5, 4x4 about 11.',
    'If part of the request is impossible (live data that needs a key or login, other apps\' data, text input on the widget, animations, photos, notifications), build the closest useful widget and explain briefly in "unsupported", in the language of the description. Never claim something works when it does not. Leave "unsupported" out when everything asked is built; do not use it for assumptions or tips.',
    'Examples: "my meetings today and tasks" -> agenda range today (tasks+events); "plan for the week" -> agenda range week, size large; "what did we discuss at the last meeting" -> meetings with actions; "next meeting" -> events range next with record.',
    'Add a buttons block ONLY when the description asks for a button, an action or quick recording; never add buttons, links or actions on your own (a countdown, counter or list needs none). Do not invent tags.',
];

const LANGUAGE_NAMES: Record<string, string> = {
    en: 'English', ru: 'Russian', es: 'Spanish', fr: 'French', de: 'German',
    zh: 'Chinese (Simplified)', ja: 'Japanese', pt: 'Portuguese', ar: 'Arabic', hi: 'Hindi',
};

/** The app's interface language by name, for the model ("en-US" -> "English"). */
export const languageName = (code: string | null | undefined): string =>
    LANGUAGE_NAMES[(code || 'en').toLowerCase().split(/[-_]/)[0]] ?? 'English';

export const buildWidgetInstruction = (now: Date, appLanguage = 'en'): string =>
    [...WIDGET_INSTRUCTION_LINES, `App language: ${languageName(appLanguage)}. All texts of the widget must be in ${languageName(appLanguage)}.`, `Today is ${isoDay(now)} (${now.toLocaleDateString('en-US', { weekday: 'long' })}). Resolve dates like "new year" or "my birthday on 3 May" to the next such date.`].join('\n');

/** The user's words, and the current widget when they ask to change it. */
export const buildWidgetRequest = (description: string, current?: WidgetSchema, appLanguage?: string): string => {
    const text = description.trim().slice(0, 1000);
    const language = appLanguage ? `\n(Write the widget's texts in ${languageName(appLanguage)}.)` : '';
    if (!current) return `Description: ${text}${language}`;
    return `Current widget:\n${JSON.stringify({ ...current, unsupported: undefined })}\n\nChange it as asked and return the whole new widget. Keep the block ids of blocks that stay. Do not add blocks or buttons that were not asked for.\nRequest: ${text}${language}`;
};

/** Constrained-sampling schema for the on-device model: valid JSON of the right shape. */
export const WIDGET_JSON_SCHEMA = {
    type: 'object',
    properties: {
        v: { type: 'integer' },
        title: { type: 'string' },
        size: { type: 'string', enum: ['small', 'medium', 'large'] },
        background: { type: 'string', enum: ['auto', 'light', 'dark', 'accent'] },
        accent: { type: 'string' },
        unsupported: { type: 'string' },
        compact: { type: 'array', maxItems: 6, items: { type: 'string' } },
        blocks: {
            type: 'array',
            minItems: 1,
            maxItems: 6,
            items: {
                type: 'object',
                properties: {
                    id: { type: 'string' },
                    type: { type: 'string', enum: ['header', 'text', 'clock', 'countdown', 'counter', 'checklist', 'quote', 'buttons', 'notes', 'tasks', 'agenda', 'events', 'meetings', 'stat', 'data'] },
                    text: { type: 'string' },
                    label: { type: 'string' },
                    title: { type: 'string' },
                    date: { type: 'string' },
                    mode: { type: 'string', enum: ['until', 'since'] },
                    repeat: { type: 'string', enum: ['none', 'yearly'] },
                    show: { type: 'string', enum: ['time', 'date', 'time_date'] },
                    step: { type: 'integer' },
                    goal: { type: 'integer' },
                    reset: { type: 'string', enum: ['never', 'daily', 'weekly', 'monthly'] },
                    items: { type: 'array', maxItems: 30, items: { type: 'string' } },
                    rotate: { type: 'string', enum: ['daily', 'tap'] },
                    tag: { type: 'string' },
                    due: { type: 'string', enum: ['any', 'today', 'overdue', 'week'] },
                    range: { type: 'string', enum: ['next', 'today', 'tomorrow', 'week'] },
                    tasks: { type: 'boolean' },
                    events: { type: 'boolean' },
                    record: { type: 'boolean' },
                    actions: { type: 'boolean' },
                    voice: { type: 'boolean' },
                    limit: { type: 'integer' },
                    metric: { type: 'string', enum: [...STAT_METRICS] },
                    source: { type: 'string', enum: [...DATA_SOURCES] },
                    lat: { type: 'number' },
                    lon: { type: 'number' },
                    place: { type: 'string' },
                    units: { type: 'string', enum: ['metric', 'imperial'] },
                    base: { type: 'string' },
                    symbols: { type: 'array', maxItems: 3, items: { type: 'string' } },
                    ids: { type: 'array', maxItems: 3, items: { type: 'string' } },
                    vs: { type: 'string' },
                    url: { type: 'string' },
                    buttons: {
                        type: 'array',
                        maxItems: 4,
                        items: {
                            type: 'object',
                            properties: {
                                label: { type: 'string' },
                                icon: { type: 'string', enum: [...WIDGET_ICONS] },
                                action: {
                                    type: 'object',
                                    properties: {
                                        kind: { type: 'string', enum: ['record', 'new', 'ask', 'digest', 'tag', 'url', 'app'] },
                                        tag: { type: 'string' },
                                        question: { type: 'string' },
                                        url: { type: 'string' },
                                        package: { type: 'string' },
                                    },
                                    required: ['kind'],
                                },
                            },
                            required: ['action'],
                        },
                    },
                },
                required: ['type'],
            },
        },
    },
    required: ['title', 'size', 'blocks'],
};
