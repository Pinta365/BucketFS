import { getBucket, getInstanceName } from "./bucketConfig.ts";
import type { BucketInstance } from "./bucketConfig.ts";
import { type Cache, getCache } from "./cache.ts";
import { StorageError } from "./errors.ts";
import { assertValidPath } from "./path.ts";

/**
 * Get the bucket instance for an operation together with its own cache, if it has one.
 */
function getBucketWithCache(name?: string): { bucket: BucketInstance; cache: Cache | null } {
    return { bucket: getBucket(name), cache: getCache(getInstanceName(name)) };
}

/**
 * Write content to a file in the bucket.
 *
 * @param path Path to the file
 * @param content Content to write (string or Uint8Array)
 * @param bucketName Optional name of the bucket instance to use
 * @throws Error if the bucket is not initialized or if the write operation fails
 *
 * @example
 * ```ts
 * // Write a text file
 * await writeFile("hello.txt", "Hello, World!");
 *
 * // Write binary data
 * const data = new Uint8Array([1, 2, 3, 4, 5]);
 * await writeFile("data.bin", data);
 *
 * // Write to a specific bucket
 * await writeFile("hello.txt", "Hello, World!", "my-custom-bucket");
 * ```
 */
export async function writeFile(path: string, content: string | Uint8Array, bucketName?: string): Promise<void> {
    assertValidPath(path);
    const { bucket, cache } = getBucketWithCache(bucketName);
    // Copied, so that changing the array during the write doesn't make the storage and the cache differ
    const data = typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content);
    const write = () => bucket.plugin.write(bucket.bucketName, path, data);

    if (!cache) {
        return await write();
    }
    await cache.change(path, write, bucket.cacheOptions?.includeWrites !== false ? data : undefined);
}

/**
 * Read content from a file in the bucket.
 *
 * @param path Path to the file
 * @param bucketName Optional name of the bucket instance to use
 * @returns File content as string, or null if the file doesn't exist
 * @throws Error if the bucket is not initialized or if the read operation fails
 *
 * @example
 * ```ts
 * // Read a file
 * const content = await readFile("hello.txt");
 * if (content !== null) {
 *   console.log(content); // "Hello, World!"
 * }
 *
 * // Read from a specific bucket
 * const content = await readFile("hello.txt", "my-custom-bucket");
 * ```
 */
export async function readFile(path: string, bucketName?: string): Promise<string | null> {
    const content = await readBuffer(path, bucketName);
    return content === null ? null : new TextDecoder().decode(content);
}

/**
 * Read content from a file in the bucket as binary data.
 *
 * @param path Path to the file
 * @param bucketName Optional name of the bucket instance to use
 * @returns File content as Uint8Array, or null if the file doesn't exist
 * @throws Error if the bucket is not initialized or if the read operation fails
 *
 * @example
 * ```ts
 * // Read a binary file
 * const buffer = await readBuffer("image.png");
 * if (buffer !== null) {
 *   // Work with Uint8Array directly
 *   console.log(buffer.length);
 * }
 *
 * // Read from a specific bucket
 * const buffer = await readBuffer("image.png", "my-custom-bucket");
 * ```
 */
export async function readBuffer(path: string, bucketName?: string): Promise<Uint8Array | null> {
    assertValidPath(path);
    const { bucket, cache } = getBucketWithCache(bucketName);
    const read = () => bucket.plugin.readBuffer(bucket.bucketName, path);

    if (!cache || bucket.cacheOptions?.includeReads === false) {
        return await read();
    }
    return cache.get(path) ?? await cache.read(path, read);
}

/**
 * Delete a file from the bucket. Does nothing if the file doesn't exist.
 *
 * @param path Path to the file
 * @param bucketName Optional name of the bucket instance to use
 * @throws Error if the bucket is not initialized or if the delete operation fails
 *
 * @example
 * ```ts
 * // Delete a file
 * await deleteFile("hello.txt");
 *
 * // Delete from a specific bucket
 * await deleteFile("hello.txt", "my-custom-bucket");
 * ```
 */
export async function deleteFile(path: string, bucketName?: string): Promise<void> {
    assertValidPath(path);
    const { bucket, cache } = getBucketWithCache(bucketName);
    const remove = () => bucket.plugin.delete(bucket.bucketName, path);

    await (cache ? cache.change(path, remove) : remove());
}

/**
 * Move or rename a file in the bucket.
 * This operation moves a file from an old path to a new path.
 * If the new path specifies a different directory, the file is moved.
 * If the new path specifies the same directory but a different name, the file is renamed.
 * If both the directory and name change, the file is moved and renamed.
 * This is typically implemented as a copy to the new path followed by a deletion of the old path.
 * An existing file at the new path is replaced, except on Dropbox where the move fails.
 *
 * @param oldPath The current path of the file
 * @param newPath The new path for the file
 * @param bucketName Optional name of the bucket instance to use
 * @throws Error if the bucket is not initialized or if the move/rename operation fails
 *
 * @example
 * ```ts
 * // Rename a file in the same directory
 * await moveFile("myfolder/oldname.txt", "myfolder/newname.txt");
 *
 * // Move a file to a different directory
 * await moveFile("myfolder/myfile.txt", "anotherfolder/myfile.txt");
 *
 * // Move and rename a file
 * await moveFile("myfolder/oldname.txt", "anotherfolder/newname.txt");
 *
 * // Move/rename in a specific bucket
 * await moveFile("old/path/file.txt", "new/path/file.txt", "my-custom-bucket");
 * ```
 */
export async function moveFile(oldPath: string, newPath: string, bucketName?: string): Promise<void> {
    assertValidPath(oldPath);
    assertValidPath(newPath);
    const { bucket, cache } = getBucketWithCache(bucketName);

    const move = async () => {
        if (oldPath !== newPath) {
            await bucket.plugin.move(bucket.bucketName, oldPath, newPath);
        } else if (!(await bucket.plugin.exists(bucket.bucketName, oldPath))) {
            throw new StorageError(`File not found: ${oldPath}`, "not-found");
        }
    };

    try {
        await (cache ? cache.change(oldPath, () => cache.change(newPath, move)) : move());
    } catch (error) {
        throw new Error(`Failed to move/rename file from ${oldPath} to ${newPath}: ${error}`, { cause: error });
    }
}

/**
 * List all files whose path starts with a prefix, including files in subdirectories.
 *
 * @param prefix Start of the paths to list (e.g., "folder/", "folder/subfolder/" or "folder/report-")
 * @param bucketName Optional name of the bucket instance to use
 * @returns Array of file paths
 * @throws Error if the bucket is not initialized or if the list operation fails
 *
 * @example
 * ```ts
 * // List all files
 * const files = await listFiles();
 * console.log(files); // ["file1.txt", "file2.txt", "folder/file3.txt"]
 *
 * // List files in a directory
 * const files = await listFiles("folder/");
 * console.log(files); // ["folder/file3.txt", "folder/file4.txt"]
 *
 * // List from a specific bucket
 * const files = await listFiles("folder/", "my-custom-bucket");
 * ```
 */
export async function listFiles(prefix?: string, bucketName?: string): Promise<string[]> {
    const bucket = getBucket(bucketName);

    return await bucket.plugin.list(bucket.bucketName, prefix);
}

/**
 * Check if a file exists in the bucket.
 *
 * @param path Path to the file
 * @param bucketName Optional name of the bucket instance to use
 * @returns True if file exists, false otherwise
 * @throws Error if the bucket is not initialized or if the check operation fails
 *
 * @example
 * ```ts
 * // Check if a file exists
 * const exists = await fileExists("hello.txt");
 * if (exists) {
 *   console.log("File exists!");
 * }
 *
 * // Check in a specific bucket
 * const exists = await fileExists("hello.txt", "my-custom-bucket");
 * ```
 */
export async function fileExists(path: string, bucketName?: string): Promise<boolean> {
    assertValidPath(path);
    const bucket = getBucket(bucketName);
    return await bucket.plugin.exists(bucket.bucketName, path);
}

/**
 * Check authentication/connection to the bucket with minimal/no operational cost.
 * For S3/R2/Spaces, uses a HEAD request on the bucket. For GCS, reads the bucket metadata.
 * For the filesystem provider, checks that the root directory exists.
 *
 * @param bucketName Optional name of the bucket instance to use
 * @returns True if authentication succeeds, false if the credentials are rejected
 * @throws Error if the bucket is not initialized or if the check fails for other reasons, for example a network failure
 *
 * @example
 * ```ts
 * const ok = await checkBucketAuth();
 * if (!ok) throw new Error("Auth failed");
 * ```
 */
export async function checkBucketAuth(bucketName?: string): Promise<boolean> {
    const bucket = getBucket(bucketName);
    return await bucket.plugin.checkAuth(bucket.bucketName);
}
