/**
 * What the AI is told to build a widget. Only the person's description (and
 * the widget being changed) is sent - never note text or tag lists. Pure, so
 * the prompt is unit-tested.
 */
import { STAT_METRICS, WIDGET_ICONS, type WidgetSchema } from './widgetSchema';

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const WIDGET_INSTRUCTION_LINES = [
    'You design an Android home-screen widget for the Vaulto notes app from the user\'s description.',
    'Reply with ONE JSON object only, no prose. The widget is data drawn by the app; you cannot write code, HTML or scripts.',
    'Schema: {"v":1,"title":string<=40,"size":"small"(2x2)|"medium"(4x2)|"large"(4x4),"background":"auto"|"light"|"dark"|"accent","accent":"#RRGGBB" or blue|green|red|orange|yellow|purple|pink|teal|gray,"blocks":[BLOCK, ...] (an array of 1 to 6 block objects),"unsupported":string (optional)}',
    'Example: {"v":1,"title":"Vacation","size":"small","background":"accent","accent":"teal","blocks":[{"type":"countdown","date":"2027-07-01","mode":"until","repeat":"none","label":"until vacation"},{"type":"buttons","buttons":[{"label":"Idea","icon":"mic","action":{"kind":"record","tag":"travel"}}]}]}',
    'BLOCK is one of (each may have "id": short lowercase id):',
    '- {"type":"header","text":string}',
    '- {"type":"text","text":string<=160,"size":"s"|"m"|"l","align":"start"|"center"}',
    '- {"type":"clock","show":"time"|"date"|"time_date"} - live clock and date',
    '- {"type":"countdown","date":"YYYY-MM-DD","mode":"until"|"since","repeat":"none"|"yearly","label":string} - days until an event, or days since (e.g. "days without smoking"); yearly for birthdays and holidays',
    '- {"type":"counter","label":string,"step":1,"goal":number (optional),"unit":string (optional),"reset":"never"|"daily"|"weekly"|"monthly"} - habit tracker; it has its own +, - and reset buttons on the widget, do not add other buttons for it (glasses of water, push-ups)',
    '- {"type":"checklist","title":string (optional),"items":[<=8 short strings],"reset":"never"|"daily"|"weekly"|"monthly"} - the widget\'s own checklist, ticked on the home screen',
    '- {"type":"quote","items":[<=30 strings],"rotate":"daily"|"tap"} - phrases, quotes, affirmations, words to learn; write the items yourself when asked for a topic',
    `- {"type":"buttons","buttons":[<=4 {"label":string<=24,"icon":${WIDGET_ICONS.map(icon => `"${icon}"`).join('|')},"action":ACTION}]}`,
    '- {"type":"notes","tag":string (optional),"pinned":boolean,"limit":1..6} - titles of the user\'s recent Vaulto notes, optionally with a #tag',
    '- {"type":"tasks","tag":string (optional),"due":"any"|"today"|"overdue"|"week","limit":1..6} - open checklist tasks from the user\'s notes',
    `- {"type":"stat","metric":${STAT_METRICS.map(metric => `"${metric}"`).join('|')},"label":string} - a number from the user's notes`,
    '- {"type":"web","url":"https://...","path":"dot.path.to.value","label":string,"prefix":string,"suffix":string,"decimals":0..4} - ONE value from a public JSON API that needs no key, refreshed every 30 minutes. Weather: https://api.open-meteo.com/v1/forecast?latitude=LAT&longitude=LON&current=temperature_2m with path current.temperature_2m and suffix "°C" (use the city\'s real coordinates). Exchange rates: https://open.er-api.com/v6/latest/USD with path rates.EUR. Crypto: https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd with path bitcoin.usd. Use only APIs you are sure exist and are free without keys.',
    'ACTION: {"kind":"record","tag":string optional} voice note | {"kind":"new","tag":optional} new note | {"kind":"ask","question":optional} ask about notes | {"kind":"tag","tag":string} open notes with a tag | {"kind":"url","url":"https://..."} | {"kind":"app","package":"com.example.app"} open an installed app by its Android package name.',
    'Rules: write all texts in the language of the description. Tags without "#", lowercase. Keep it small: a 2x2 widget fits about 4 rows, 4x2 about 5, 4x4 about 11.',
    'If part of the request is impossible (live data that needs a key or login, other apps\' data, text input on the widget, animations, photos, notifications), build the closest useful widget and explain briefly in "unsupported", in the language of the description. Never claim something works when it does not. Leave "unsupported" out when everything asked is built; do not use it for assumptions or tips.',
    'Buttons only for actions the user asked for or that clearly fit (e.g. record into the tag the widget is about). Do not invent tags.',
];

export const buildWidgetInstruction = (now: Date): string =>
    [...WIDGET_INSTRUCTION_LINES, `Today is ${isoDay(now)} (${now.toLocaleDateString('en-US', { weekday: 'long' })}). Resolve dates like "new year" or "my birthday on 3 May" to the next such date.`].join('\n');

/** The user's words, and the current widget when they ask to change it. */
export const buildWidgetRequest = (description: string, current?: WidgetSchema): string => {
    const text = description.trim().slice(0, 1000);
    if (!current) return `Description: ${text}`;
    return `Current widget:\n${JSON.stringify({ ...current, unsupported: undefined })}\n\nChange it as asked and return the whole new widget. Keep the block ids of blocks that stay.\nRequest: ${text}`;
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
        blocks: {
            type: 'array',
            minItems: 1,
            maxItems: 6,
            items: {
                type: 'object',
                properties: {
                    type: { type: 'string', enum: ['header', 'text', 'clock', 'countdown', 'counter', 'checklist', 'quote', 'buttons', 'notes', 'tasks', 'stat', 'web'] },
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
                    limit: { type: 'integer' },
                    metric: { type: 'string', enum: [...STAT_METRICS] },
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
                                        kind: { type: 'string', enum: ['record', 'new', 'ask', 'tag', 'url', 'app'] },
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
