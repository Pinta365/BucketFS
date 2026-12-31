/**
 * Cross-runtime filesystem compatibility layer.
 * Provides filesystem operations that work across Deno, Node.js, and Bun.
 * Uses standard runtime APIs to avoid external dependencies.
 */

export { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
export { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { mkdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Gets information about a path, or null if nothing exists there.
 */
async function statOrNull(path: string): Promise<Awaited<ReturnType<typeof stat>> | null> {
    try {
        return await stat(path);
    } catch (error) {
        const code = (error as { code?: string }).code;
        // ENOTDIR means that a parent in the path is a file
        if (code === "ENOENT" || code === "ENOTDIR") {
            return null;
        }
        throw error;
    }
}

/**
 * Checks if the specified path is a directory.
 *
 * @param path - The path to check.
 * @returns True if the path exists and is a directory, false otherwise.
 */
export async function isDir(path: string): Promise<boolean> {
    return (await statOrNull(path))?.isDirectory() ?? false;
}

/**
 * Checks if the specified path is a regular file.
 *
 * @param path - The path to check.
 * @returns True if the path exists and is a regular file, false otherwise.
 */
export async function isFile(path: string): Promise<boolean> {
    return (await statOrNull(path))?.isFile() ?? false;
}

/**
 * Creates a temporary directory with an optional prefix.
 *
 * @param prefix - Optional prefix for the temporary directory name.
 * @returns The path to the created temporary directory.
 */
export async function mktempdir(prefix?: string): Promise<string> {
    // Use Deno's native API when available
    if (typeof Deno !== "undefined" && Deno.makeTempDir) {
        return await Deno.makeTempDir({ prefix });
    }

    // Fallback for Node.js/Bun: generate random directory name
    const tempDir = tmpdir();

    // Generate a unique random suffix
    const timestamp = Date.now().toString(36);
    const randomPart1 = Math.random().toString(36).replace("0.", "");
    const randomPart2 = Math.random().toString(36).replace("0.", "");
    const randomSuffix = `${timestamp}-${randomPart1}-${randomPart2}`;

    // Construct the directory path
    const dirPath = prefix
        ? join(tempDir, prefix.endsWith("-") ? `${prefix}${randomSuffix}` : `${prefix}-${randomSuffix}`)
        : join(tempDir, randomSuffix);

    // Create the directory
    await mkdir(dirPath, { recursive: true });

    return dirPath;
}
