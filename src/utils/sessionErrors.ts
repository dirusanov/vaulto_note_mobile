/**
 * Errors of a request whose session could not be used. Kept free of app imports
 * so getErrorMessage and the tests can load them.
 */

export const SESSION_EXPIRED = 'session_expired';
export const SERVER_UNREACHABLE = 'server_unreachable';

/** The session cannot be renewed: the user has to sign in again. */
export class SessionExpiredError extends Error {
    constructor() {
        super(SESSION_EXPIRED);
        this.name = 'SessionExpiredError';
    }
}

/** The session could not be renewed right now (offline, server down). */
export class ServerUnreachableError extends Error {
    constructor() {
        super(SERVER_UNREACHABLE);
        this.name = 'ServerUnreachableError';
    }
}

const messageOf = (error: unknown): string => {
    if (typeof error === 'string') return error;
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' ? message : '';
};

export const isSessionExpiredError = (error: unknown): boolean =>
    (error as { name?: string } | null)?.name === 'SessionExpiredError' || messageOf(error) === SESSION_EXPIRED;

export const isServerUnreachableError = (error: unknown): boolean =>
    (error as { name?: string } | null)?.name === 'ServerUnreachableError' || messageOf(error) === SERVER_UNREACHABLE;

export const ACCOUNT_REQUIRED = 'account_required';

/**
 * The session is fine, but the feature needs a real account (a guest asked for
 * cloud AI). Not a reason to drop the session or to say it has expired.
 */
export class AccountRequiredError extends Error {
    constructor() {
        super(ACCOUNT_REQUIRED);
        this.name = 'AccountRequiredError';
    }
}

export const isAccountRequiredError = (error: unknown): boolean =>
    (error as { name?: string } | null)?.name === 'AccountRequiredError' || messageOf(error) === ACCOUNT_REQUIRED;

const ACCOUNT_REQUIRED_DETAIL = /^authentication required/i;

/**
 * Whether a refusal means "this needs an account" rather than "your token is
 * no longer valid". The gateway answers a guest with 401 "Authentication
 * required…" (an expired token reads "Invalid credentials"); a newer gateway may
 * answer 403 with the reason `account_required`.
 */
export const isAccountRequiredAnswer = (status: number | undefined, body: unknown): boolean => {
    if (status !== 401 && status !== 403) return false;
    if (!body || typeof body !== 'object') {
        return typeof body === 'string' && (body === ACCOUNT_REQUIRED || ACCOUNT_REQUIRED_DETAIL.test(body.trim()));
    }
    const data = body as Record<string, any>;
    const detail = data.detail;
    const reasons = [
        data.code, data.reason, data.error, data.meta?.reason,
        detail?.code, detail?.reason, detail?.error, detail?.meta?.reason,
        typeof detail === 'string' ? detail : undefined,
    ];
    if (reasons.some((reason) => reason === ACCOUNT_REQUIRED)) return true;
    const texts = [detail, data.message, detail?.message];
    return texts.some((text) => typeof text === 'string' && ACCOUNT_REQUIRED_DETAIL.test(text.trim()));
};

/** The same check on a fetch() Response; the body stays readable for the caller. */
export const isAccountRequiredResponse = async (
    response: { status: number; clone?: () => { json: () => Promise<unknown> } },
): Promise<boolean> => {
    if (response.status !== 401 && response.status !== 403) return false;
    if (typeof response.clone !== 'function') return false;
    try {
        return isAccountRequiredAnswer(response.status, await response.clone().json());
    } catch {
        return false;
    }
};
