/**
 * Which local user id now owns notes written under an earlier one.
 *
 * On first launch notes are saved under a provisional local id until the guest
 * session exists; then they move to the guest id (AuthContext). Work that
 * started before the move (a cloud transcription that waited for the session)
 * must finish on the new owner, not be dropped as if the user had signed out.
 * Pure, no imports: tested under node.
 */
const adopted = new Map<string, string>();

export const noteLocalOwnerAdopted = (fromUserId: string, toUserId: string): void => {
    if (fromUserId && toUserId && fromUserId !== toUserId) adopted.set(fromUserId, toUserId);
};

export const currentLocalOwner = (userId: string): string => {
    let current = userId;
    // Bounded: a chain is at most provisional -> guest.
    for (let step = 0; step < 4 && adopted.has(current); step++) {
        current = adopted.get(current) as string;
    }
    return current;
};

/** Earlier ids whose notes now belong to `owner` (a provisional id, for a guest). */
export const localOwnerAliases = (owner: string): string[] =>
    [...adopted.keys()].filter((from) => from !== owner && currentLocalOwner(from) === owner);
