/**
 * What to do before something that needs notifications (a task reminder, the
 * weekly summary): nothing when they are allowed; explain why, then show the
 * system dialog when it can still appear; otherwise only Settings can turn them
 * on (Android shows the dialog at most twice, iOS once).
 */
export type NotificationAskStep = 'granted' | 'explain' | 'blocked';

export function notificationAskStep(status: { granted: boolean; canAskAgain: boolean }): NotificationAskStep {
    if (status.granted) return 'granted';
    return status.canAskAgain ? 'explain' : 'blocked';
}
