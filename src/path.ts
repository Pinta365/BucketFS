import { StorageError } from "./errors.ts";

/**
 * Reject paths that no provider can store safely.
 *
 * Empty paths address the bucket itself, and `.` or `..` segments are resolved by URL parsers and
 * filesystems, which would make the operation hit another file or even another bucket.
 */
export function assertValidPath(path: string): void {
    if (typeof path !== "string" || /^\/*$/.test(path)) {
        throw new StorageError("Invalid path: the path is empty", "invalid-path");
    }
    if (path.split("/").some((segment) => segment === "." || segment === "..")) {
        throw new StorageError(`Invalid path "${path}": "." and ".." segments are not allowed`, "invalid-path");
    }
}
