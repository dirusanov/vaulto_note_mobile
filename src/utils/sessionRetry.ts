import { AccountRequiredError, ServerUnreachableError, SessionExpiredError } from './sessionErrors';

/**
 * A fetch to our own API that survives an access token expiring between two
 * requests: on 401 the shared refresh runs and the request is sent once more.
 * Only a session that cannot be renewed ends in SessionExpiredError. Pure (the
 * app wires storage, refresh and fetch in api/sessionFetch.ts), so tests can load it.
 */
export type RefreshOutcome =
    | { kind: 'success'; accessToken: string }
    | { kind: 'invalid_refresh' }
    | { kind: 'transient_failure' };

export type SessionFetchDeps = {
    getToken: () => Promise<string | null>;
    refresh: () => Promise<RefreshOutcome>;
    send: (url: string, init: RequestInit) => Promise<{ status: number }>;
    /** The session is gone for good: sign out and ask the user to sign in again. */
    onExpired: () => Promise<void> | void;
    /**
     * The answer says the feature needs an account (a guest asked for cloud AI),
     * not that the token is stale. Optional: without it every 401 is a token.
     */
    isAccountRequired?: (response: { status: number }) => Promise<boolean>;
    /** The session belongs to a guest: it has nothing to renew and no cloud AI. */
    isGuest?: () => Promise<boolean>;
    /** Offer a sign-in for the feature; the session itself is kept. */
    onAccountRequired?: () => Promise<void> | void;
};

export const createSessionFetch = <R extends { status: number }>(deps: Omit<SessionFetchDeps, 'send' | 'isAccountRequired'> & {
    send: (url: string, init: RequestInit) => Promise<R>;
    isAccountRequired?: (response: R) => Promise<boolean>;
}) => async (url: string, buildInit: (accessToken: string) => RequestInit): Promise<R> => {
    const token = await deps.getToken();
    if (!token) throw new Error('Sign in required to use Vaulto AI.');

    const accountRequired = async (): Promise<never> => {
        await deps.onAccountRequired?.();
        throw new AccountRequiredError();
    };

    const first = await deps.send(url, buildInit(token));
    if ((first.status === 401 || first.status === 403) && await deps.isAccountRequired?.(first)) {
        return accountRequired();
    }
    if (first.status !== 401) return first;
    // A guest has no refresh token, and the endpoints behind this fetch need an
    // account anyway: say so instead of "your session has expired", and keep the
    // guest session (its notes and free minutes) as it is.
    if (await deps.isGuest?.()) return accountRequired();

    const refresh = await deps.refresh();
    if (refresh.kind === 'transient_failure') {
        // Offline or the sign-in service is down: never a reason to sign out.
        throw new ServerUnreachableError();
    }
    if (refresh.kind === 'success') {
        const second = await deps.send(url, buildInit(refresh.accessToken));
        if ((second.status === 401 || second.status === 403) && await deps.isAccountRequired?.(second)) {
            return accountRequired();
        }
        if (second.status !== 401) return second;
        // A brand-new token refused as well: the account itself needs a sign-in.
    }
    await deps.onExpired();
    throw new SessionExpiredError();
};
