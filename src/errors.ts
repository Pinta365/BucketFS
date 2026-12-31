/**
 * The kinds of failure a storage provider can report.
 * - `not-found`: The file (or, where the provider tells them apart, the bucket) doesn't exist
 * - `unauthorized`: The credentials were rejected or lack access
 * - `invalid-path`: The path can't be used, for example because it contains `..`
 * - `other`: Everything else, for example a server error
 */
export type StorageErrorKind = "not-found" | "unauthorized" | "invalid-path" | "other";

/**
 * Error thrown when a storage provider rejects or fails an operation.
 * Network failures are not wrapped, they surface as whatever `fetch` throws.
 */
export class StorageError extends Error {
    /** What kind of failure this is */
    readonly kind: StorageErrorKind;
    /** HTTP status code, when the provider answered with one */
    readonly status?: number;

    /**
     * @param message Description of the failure
     * @param kind What kind of failure this is
     * @param status HTTP status code, if any
     */
    constructor(message: string, kind: StorageErrorKind = "other", status?: number) {
        super(message);
        this.name = "StorageError";
        this.kind = kind;
        this.status = status;
    }
}

/**
 * Check if an error means that the file doesn't exist.
 */
export function isNotFound(error: unknown): boolean {
    return error instanceof StorageError && error.kind === "not-found";
}

/**
 * Run an authentication check. Rejected credentials give `false`, all other failures are thrown.
 */
export async function authSucceeds(check: () => Promise<unknown>): Promise<boolean> {
    try {
        await check();
        return true;
    } catch (error) {
        if (error instanceof StorageError && error.kind === "unauthorized") {
            return false;
        }
        throw error;
    }
}

/**
 * Map a HTTP status code to an error kind.
 */
export function kindFromStatus(status: number): StorageErrorKind {
    if (status === 404) return "not-found";
    if (status === 401 || status === 403) return "unauthorized";
    return "other";
}
