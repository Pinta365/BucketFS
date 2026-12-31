import type { BucketConfig, StorageProvider } from "./bucketConfig.ts";

/**
 * Plugin interface for storage providers.
 * All storage provider plugins must implement this interface.
 */
export interface ProviderPlugin {
    /**
     * Write content to a file.
     * @param bucketName The name of the bucket
     * @param path Path to the file
     * @param content Content to write (string or Uint8Array)
     */
    write(bucketName: string, path: string, content: string | Uint8Array): Promise<void>;

    /**
     * Read content from a file as a string.
     * @param bucketName The name of the bucket
     * @param path Path to the file
     * @returns File content as string, or null if the file doesn't exist
     */
    read(bucketName: string, path: string): Promise<string | null>;

    /**
     * Read content from a file as binary data.
     * @param bucketName The name of the bucket
     * @param path Path to the file
     * @returns File content as Uint8Array, or null if the file doesn't exist
     */
    readBuffer(bucketName: string, path: string): Promise<Uint8Array | null>;

    /**
     * Delete a file. Does nothing if the file doesn't exist.
     * @param bucketName The name of the bucket
     * @param path Path to the file
     */
    delete(bucketName: string, path: string): Promise<void>;

    /**
     * Move or rename a file. Fails if the file doesn't exist.
     * @param bucketName The name of the bucket
     * @param oldPath The current path of the file
     * @param newPath The new path for the file
     */
    move(bucketName: string, oldPath: string, newPath: string): Promise<void>;

    /**
     * List all files whose path starts with a prefix.
     * @param bucketName The name of the bucket
     * @param prefix Start of the paths to list, not necessarily a whole directory name (optional)
     * @returns Array of file paths
     */
    list(bucketName: string, prefix?: string): Promise<string[]>;

    /**
     * Check if a file exists.
     * @param bucketName The name of the bucket
     * @param path Path to the file
     * @returns True if file exists, false otherwise
     */
    exists(bucketName: string, path: string): Promise<boolean>;

    /**
     * Check authentication/connection to the bucket.
     * @param bucketName The name of the bucket
     * @returns True if authentication succeeds, false if the credentials are rejected. Other failures are thrown
     */
    checkAuth(bucketName: string): Promise<boolean>;
}

/**
 * Factory function type for creating plugin instances.
 * Plugins receive the full BucketConfig and are responsible for extracting
 * and validating their own required fields.
 */
export type PluginFactory = (config: BucketConfig) => Promise<ProviderPlugin>;

/**
 * The available plugins, imported only when they are needed.
 * The import paths must be string literals, otherwise bundlers and the npm version of the package can't resolve them.
 */
const pluginModules: Record<StorageProvider, () => Promise<{ createPlugin: PluginFactory }>> = {
    "aws-s3": () => import("./plugins/aws-s3/index.ts"),
    "cf-r2": () => import("./plugins/cf-r2/index.ts"),
    "do-spaces": () => import("./plugins/do-spaces/index.ts"),
    "dropbox": () => import("./plugins/dropbox/index.ts"),
    "fs": () => import("./plugins/fs/index.ts"),
    "gcs": () => import("./plugins/gcs/index.ts"),
    "memory": () => import("./plugins/memory/index.ts"),
};

/**
 * Create a plugin instance for a bucket.
 * @param config The full bucket configuration
 * @returns A new plugin instance
 */
export async function loadPlugin(config: BucketConfig): Promise<ProviderPlugin> {
    if (!Object.hasOwn(pluginModules, config.provider)) {
        throw new Error(`Unknown storage provider "${config.provider}"`);
    }
    const { createPlugin } = await pluginModules[config.provider]();
    return await createPlugin(config);
}
