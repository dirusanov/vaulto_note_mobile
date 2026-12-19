/**
 * Widgets made without AI: pick a template, fill a short form. Available to
 * everyone (guests, free accounts without tokens, no on-device model) and the
 * fallback when generation fails. Each template builds a raw schema that goes
 * through the same validator as an AI reply.
 */
import { validateWidgetSchema, type ValidationResult } from './widgetSchema';

export type TemplateField =
    | { key: string; kind: 'text'; max: number }
    | { key: string; kind: 'date' }
    | { key: string; kind: 'number'; min: number; max: number }
    | { key: string; kind: 'lines'; maxItems: number }
    | { key: string; kind: 'tag' }
    | { key: string; kind: 'choice'; options: string[] };

export type WidgetTemplate = {
    id: string;
    /** i18n key under widgets.templates.<id> (title, description, fields.<key>). */
    fields: TemplateField[];
    defaults: Record<string, string>;
    build: (values: Record<string, string>) => unknown;
};

const lines = (value: string | undefined) => (value ?? '').split('\n').map(item => item.trim()).filter(Boolean);
const tagOf = (value: string | undefined) => (value ?? '').trim().replace(/^#+/, '') || undefined;

export const WIDGET_TEMPLATES: WidgetTemplate[] = [
    {
        id: 'countdown',
        fields: [{ key: 'label', kind: 'text', max: 40 }, { key: 'date', kind: 'date' }, { key: 'repeat', kind: 'choice', options: ['none', 'yearly'] }],
        defaults: { label: '', date: '', repeat: 'none' },
        build: v => ({
            title: v.label, size: 'small',
            blocks: [{ type: 'countdown', date: v.date, mode: 'until', repeat: v.repeat, label: v.label }],
        }),
    },
    {
        id: 'since',
        fields: [{ key: 'label', kind: 'text', max: 40 }, { key: 'date', kind: 'date' }],
        defaults: { label: '', date: '' },
        build: v => ({
            title: v.label, size: 'small', accent: 'green',
            blocks: [{ type: 'countdown', date: v.date, mode: 'since', label: v.label }],
        }),
    },
    {
        id: 'habit',
        fields: [
            { key: 'label', kind: 'text', max: 40 },
            { key: 'goal', kind: 'number', min: 0, max: 1000 },
            { key: 'reset', kind: 'choice', options: ['daily', 'weekly', 'monthly', 'never'] },
        ],
        defaults: { label: '', goal: '8', reset: 'daily' },
        build: v => ({
            title: v.label, size: 'small', accent: 'teal',
            blocks: [{ type: 'counter', label: v.label, step: 1, goal: Number(v.goal) || undefined, reset: v.reset }],
        }),
    },
    {
        id: 'checklist',
        fields: [
            { key: 'title', kind: 'text', max: 40 },
            { key: 'items', kind: 'lines', maxItems: 8 },
            { key: 'reset', kind: 'choice', options: ['daily', 'weekly', 'never'] },
        ],
        defaults: { title: '', items: '', reset: 'daily' },
        build: v => ({
            title: v.title, size: 'medium', accent: 'purple',
            blocks: [
                ...(v.title ? [{ type: 'header', text: v.title }] : []),
                { type: 'checklist', items: lines(v.items), reset: v.reset },
            ],
        }),
    },
    {
        id: 'quotes',
        fields: [{ key: 'items', kind: 'lines', maxItems: 30 }, { key: 'rotate', kind: 'choice', options: ['daily', 'tap'] }],
        defaults: { items: '', rotate: 'daily' },
        build: v => ({
            title: lines(v.items)[0] ?? '', size: 'medium', accent: 'orange',
            blocks: [{ type: 'quote', items: lines(v.items), rotate: v.rotate }],
        }),
    },
    {
        id: 'record',
        fields: [{ key: 'tags', kind: 'lines', maxItems: 3 }],
        defaults: { tags: '' },
        build: v => {
            const tags = lines(v.tags).map(tagOf).filter((tag): tag is string => !!tag).slice(0, 3);
            const buttons = tags.length
                ? tags.map(tag => ({ label: `#${tag}`, icon: 'mic', action: { kind: 'record', tag } }))
                : [{ label: '', icon: 'mic', action: { kind: 'record' } }, { label: '', icon: 'edit', action: { kind: 'new' } }, { label: '', icon: 'ask', action: { kind: 'ask' } }];
            return { title: 'Vaulto', size: 'medium', blocks: [{ type: 'buttons', buttons }] };
        },
    },
    {
        id: 'tasks',
        fields: [{ key: 'tag', kind: 'tag' }, { key: 'due', kind: 'choice', options: ['any', 'today', 'overdue', 'week'] }],
        defaults: { tag: '', due: 'any' },
        build: v => ({
            title: tagOf(v.tag) ? `#${tagOf(v.tag)}` : '', size: 'medium',
            blocks: [
                { type: 'header', text: tagOf(v.tag) ? `#${tagOf(v.tag)}` : '✓' },
                { type: 'tasks', tag: tagOf(v.tag), due: v.due, limit: 4 },
            ],
        }),
    },
    {
        id: 'notes',
        fields: [{ key: 'tag', kind: 'tag' }],
        defaults: { tag: '' },
        build: v => ({
            title: tagOf(v.tag) ? `#${tagOf(v.tag)}` : '', size: 'medium',
            blocks: [
                ...(tagOf(v.tag) ? [{ type: 'header', text: `#${tagOf(v.tag)}` }] : []),
                { type: 'notes', tag: tagOf(v.tag), limit: tagOf(v.tag) ? 3 : 4 },
            ],
        }),
    },
    {
        id: 'clock',
        fields: [{ key: 'text', kind: 'text', max: 80 }],
        defaults: { text: '' },
        build: v => ({
            title: '', size: 'medium',
            blocks: [{ type: 'clock', show: 'time_date' }, ...(v.text?.trim() ? [{ type: 'text', text: v.text, size: 's', align: 'center' }] : [])],
        }),
    },
];

export const templateById = (id: string) => WIDGET_TEMPLATES.find(item => item.id === id);

export const buildFromTemplate = (id: string, values: Record<string, string>): ValidationResult => {
    const template = templateById(id);
    if (!template) return { ok: false, errors: [{ path: '', code: 'unknown_template' }] };
    return validateWidgetSchema(template.build({ ...template.defaults, ...values }));
};
