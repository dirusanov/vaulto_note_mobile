/**
 * Asks the Vaulto server for the external data of saved widgets (rates,
 * crypto, weather, news) and hands the ready lines to the home screen. Runs
 * while the app is open (start, return to the app, every 15 minutes while it
 * stays open, after saving a widget). Nothing goes from the phone to the data
 * providers directly. A failure keeps the last values; the widget shows
 * their time.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import i18n from 'i18next';
import { fetchWithSession } from '../api/sessionFetch';
import { API_URL } from '../utils/env';
import { getWidgetData, listWidgets, setWidgetData } from './widgetBridge';
import {
    dueDataItems, formatDataView, nextRefreshAt, parseDataResponse, usesServerData,
    type DataMeta, type DataRequestItem, type DataResponseItem,
} from './widgetData';
import type { DataBlock, WidgetSchema } from './widgetSchema';

const DATA_URL = `${API_URL}/widgets/data`;
const META_KEY = 'vaulto_widget_data_meta_v1';

const readMeta = async (): Promise<DataMeta> => {
    try {
        const parsed = JSON.parse((await AsyncStorage.getItem(META_KEY)) || '{}');
        return parsed && typeof parsed === 'object' ? parsed as DataMeta : {};
    } catch {
        return {};
    }
};

/** The server's answers by key; none when it cannot be reached or does not answer (404 before it is deployed). */
const requestItems = async (items: DataRequestItem[]): Promise<Map<string, DataResponseItem>> => {
    let status = 0;
    let body: unknown = null;
    try {
        const response = await fetchWithSession(DATA_URL, (token) => ({
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ items }),
        }));
        status = response.status;
        body = await response.json().catch(() => null);
    } catch {
        // Offline, no session: the widgets keep their last values.
    }
    const { items: answers } = parseDataResponse(status, body);
    return new Map<string, DataResponseItem>(answers.map(item => [item.key, item]));
};

/**
 * Lines for a widget that is not saved yet (the builder's preview): asked once,
 * nothing stored. A block with no answer says "Data not available yet" instead
 * of loading for ever.
 */
export const previewWidgetData = async (widget: { id: string; schema: WidgetSchema }): Promise<{ blocks: Record<string, unknown> }> => {
    const now = Date.now();
    const items = dueDataItems([widget], {}, now, true);
    if (!items.length) return { blocks: {} };
    const byKey = await requestItems(items);
    const locale = i18n.language || 'en';
    const blocks: Record<string, unknown> = {};
    for (const item of items) {
        const blockId = item.key.slice(widget.id.length + 1);
        const block = widget.schema.blocks.find((b): b is DataBlock => b.type === 'data' && b.id === blockId);
        if (!block) continue;
        const answer = byKey.get(item.key);
        const view = answer?.ok
            ? formatDataView(block, answer.data, Date.parse(answer.fetched_at ?? '') || now, locale, answer.stale)
            : null;
        blocks[blockId] = view ?? { unavailable: true, fetchedAt: 0, triedAt: now };
    }
    return { blocks };
};

let running: Promise<void> = Promise.resolve();

export const refreshWidgetData = (options: { force?: boolean } = {}): Promise<void> => {
    running = running.then(async () => {
        const widgets = (await listWidgets()).filter(widget => usesServerData(widget.schema));
        if (!widgets.length) return;
        const meta = await readMeta();
        const now = Date.now();
        const items = dueDataItems(widgets, meta, now, options.force);
        if (!items.length) return;

        const byKey = await requestItems(items);
        const locale = i18n.language || 'en';

        for (const widget of widgets) {
            const asked = items.filter(item => item.key.startsWith(`${widget.id}:`));
            if (!asked.length) continue;
            const stored = await getWidgetData(widget.id);
            const blocks = { ...stored.blocks };
            for (const item of asked) {
                const blockId = item.key.slice(widget.id.length + 1);
                const block = widget.schema.blocks.find((b): b is DataBlock => b.type === 'data' && b.id === blockId);
                const answer = byKey.get(item.key) ?? null;
                meta[item.key] = { triedAt: now, nextAt: nextRefreshAt(answer, now) };
                if (!block) continue;
                if (answer?.ok) {
                    const fetchedAt = Date.parse(answer.fetched_at ?? '') || now;
                    const view = formatDataView(block, answer.data, fetchedAt, locale, answer.stale);
                    if (view) blocks[blockId] = view;
                } else if (blocks[blockId] && typeof blocks[blockId] === 'object' && !(blocks[blockId] as { unavailable?: boolean }).unavailable) {
                    blocks[blockId] = { ...(blocks[blockId] as object), stale: true };
                } else {
                    // Nothing shown yet: say so honestly (and when it was tried), not "open Vaulto".
                    blocks[blockId] = { unavailable: true, fetchedAt: 0, triedAt: now };
                }
            }
            // Blocks no longer in the widget are dropped.
            for (const key of Object.keys(blocks)) {
                if (!widget.schema.blocks.some(b => b.type === 'data' && b.id === key)) delete blocks[key];
            }
            await setWidgetData(widget.id, { blocks }).catch(() => undefined);
        }
        await AsyncStorage.setItem(META_KEY, JSON.stringify(meta)).catch(() => undefined);
    }).catch(() => undefined);
    return running;
};
