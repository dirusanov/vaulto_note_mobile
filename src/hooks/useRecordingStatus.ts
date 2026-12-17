import { useEffect, useState, useSyncExternalStore } from 'react';
import {
    getActiveTranscriptions,
    getPendingTranscriptions,
    PendingTranscription,
    subscribeActiveTranscriptions,
    subscribePendingTranscriptions,
} from '../services/pendingTranscriptions';

/** The user's recordings still waiting for text, kept current (empty while unknown). */
export const usePendingTranscriptions = (userId: string | null | undefined): PendingTranscription[] => {
    const [items, setItems] = useState<PendingTranscription[]>([]);
    useEffect(() => {
        setItems([]);
        if (!userId) return undefined;
        let active = true;
        const unsubscribe = subscribePendingTranscriptions((changedUserId, next) => {
            if (active && changedUserId === userId) setItems(next);
        });
        void getPendingTranscriptions(userId).then((next) => { if (active) setItems(next); }).catch(() => undefined);
        return () => {
            active = false;
            unsubscribe();
        };
    }, [userId]);
    return items;
};

/** Ids of the recordings being transcribed right now in this app session. */
export const useActiveTranscriptions = (): ReadonlySet<string> =>
    useSyncExternalStore(subscribeActiveTranscriptions, getActiveTranscriptions);
