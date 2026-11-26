export type HomeStatusId = 'reset-recovery' | 'sync-locked' | 'signed-out-locked' | 'offline';

export type HomeStatusPrimaryAction = 'review-recovery' | 'unlock' | 'sign-in';
export type HomeStatusAction = HomeStatusPrimaryAction | 'reset-access';

export interface HomeStatus {
    id: HomeStatusId;
    /** The safe, direct action. Destructive recovery is deliberately separate. */
    action?: HomeStatusPrimaryAction;
    /** Reset access is offered only inside the details sheet for this status. */
    allowsResetAccess?: boolean;
    lockedCount?: number;
    /** Offline copy differs for local-only guests and accounts with sync. */
    signedIn?: boolean;
}

export interface HomeStatusState {
    signedIn: boolean;
    isOffline: boolean;
    syncLocked: boolean;
    resetRecoveryPending: boolean;
    lockedCount: number;
}

export interface HomeStatusPresentation {
    statuses: HomeStatus[];
    primary: HomeStatus | null;
    additionalCount: number;
}

const PRIORITY: Record<HomeStatusId, number> = {
    // Recovery and encryption affect access/backups; connectivity is informational.
    'reset-recovery': 0,
    'sync-locked': 1,
    'signed-out-locked': 2,
    offline: 3,
};

/** Current conditions only: no history, dismissal state, or notification queue. */
export const getHomeStatusPresentation = (state: HomeStatusState): HomeStatusPresentation => {
    const statuses: HomeStatus[] = [];

    if (state.signedIn && state.resetRecoveryPending) {
        statuses.push({ id: 'reset-recovery', action: 'review-recovery' });
    }
    if (state.signedIn && state.syncLocked) {
        statuses.push({ id: 'sync-locked', action: 'unlock', allowsResetAccess: true });
    }
    if (!state.signedIn && state.lockedCount > 0) {
        statuses.push({ id: 'signed-out-locked', action: 'sign-in', lockedCount: state.lockedCount });
    }
    if (state.isOffline) {
        statuses.push({ id: 'offline', signedIn: state.signedIn });
    }

    statuses.sort((a, b) => PRIORITY[a.id] - PRIORITY[b.id]);
    return {
        statuses,
        primary: statuses[0] ?? null,
        additionalCount: Math.max(0, statuses.length - 1),
    };
};
