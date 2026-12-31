/**
 * Local filesystem storage implementation for fs bucket provider.
 * Uses cross-runtime compatible filesystem APIs (Deno, Node.js, Bun).
 */
import { StorageError } from "../../errors.ts";
import {
    dirname,
    isAbsolute,
    isDir,
    isFile,
    join,
    mkdir,
    readdir,
    readFile,
    relative,
    rename,
    resolve,
    sep,
    unlink,
    writeFile,
} from "./fsCompat.ts";

export class FSStorage {
    private rootDirectory: string;

    constructor(rootDirectory: string) {
        this.rootDirectory = resolve(rootDirectory);
    }

    /**
     * Get the full path for a file.
     * Throws if the path leads outside the root directory.
     */
    private getFullPath(path: string): string {
        const fullPath = join(this.rootDirectory, path);
        const relativePath = relative(this.rootDirectory, fullPath);
        if (relativePath === ".." || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
            throw new StorageError(`Invalid path "${path}": it is outside the root directory`, "invalid-path");
        }
        return fullPath;
    }

    /**
     * Write content to a file path.
     * Automatically creates the root directory and parent directories if they don't exist.
     */
    async write(path: string, content: string | Uint8Array): Promise<void> {
        const fullPath = this.getFullPath(path);
        await mkdir(dirname(fullPath), { recursive: true });
        await writeFile(fullPath, content);
    }

    /**
     * Read content from a file path.
     */
    async read(path: string): Promise<Uint8Array | null> {
        const fullPath = this.getFullPath(path);

        if (!(await isFile(fullPath))) {
            return null;
        }

        try {
            // Copied to a plain Uint8Array, since the methods of a Node.js Buffer behave differently
            return new Uint8Array(await readFile(fullPath));
        } catch (error) {
            if ((error as { code?: string }).code === "ENOENT") {
                return null;
            }
            throw error;
        }
    }

    /**
     * Delete a file at the given path.
     */
    async delete(path: string): Promise<void> {
        const fullPath = this.getFullPath(path);

        if (await isFile(fullPath)) {
            await unlink(fullPath);
        }
    }

    /**
     * Check if a file exists at the given path.
     */
    async exists(path: string): Promise<boolean> {
        return await isFile(this.getFullPath(path));
    }

    /**
     * List all file paths, optionally filtered by prefix.
     * Returns relative paths (not full paths).
     */
    async list(prefix: string = ""): Promise<string[]> {
        const normalizedPrefix = prefix.replaceAll(sep, "/").replace(/^\/+/, "");
        // The last part of the prefix may be an incomplete name, so start in the directory above it
        const startDirectory = normalizedPrefix.slice(0, normalizedPrefix.lastIndexOf("/") + 1);
        const files: string[] = [];

        const traverseDir = async (dir: string): Promise<void> => {
            if (!(await isDir(dir))) {
                return;
            }

            for (const entry of await readdir(dir)) {
                const fullPath = join(dir, entry);

                if (await isFile(fullPath)) {
                    files.push(relative(this.rootDirectory, fullPath).replaceAll(sep, "/"));
                } else {
                    await traverseDir(fullPath);
                }
            }
        };

        await traverseDir(this.getFullPath(startDirectory));

        return files.filter((file) => file.startsWith(normalizedPrefix));
    }

    /**
     * Move a file from oldPath to newPath.
     */
    async move(oldPath: string, newPath: string): Promise<void> {
        const sourcePath = this.getFullPath(oldPath);
        const targetPath = this.getFullPath(newPath);

        if (!(await isFile(sourcePath))) {
            throw new StorageError(`File not found: ${oldPath}`, "not-found");
        }

        await mkdir(dirname(targetPath), { recursive: true });
        try {
            await rename(sourcePath, targetPath);
        } catch (error) {
            // Renaming doesn't work between devices, for example when a subdirectory is a mounted disk
            if ((error as { code?: string }).code !== "EXDEV") {
                throw error;
            }
            await writeFile(targetPath, await readFile(sourcePath));
            await unlink(sourcePath);
        }
    }

    /**
     * Get the root directory path.
     */
    get root(): string {
        return this.rootDirectory;
    }
}
