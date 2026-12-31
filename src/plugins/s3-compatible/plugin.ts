import type { BucketConfig } from "../../bucketConfig.ts";
import { authSucceeds } from "../../errors.ts";
import type { ProviderPlugin } from "../../plugin.ts";
import {
    checkBucketAccess,
    copyObject,
    deleteObject,
    downloadObject,
    listObjects,
    objectExists,
    type S3Connection,
    uploadObject,
} from "./api.ts";

/**
 * Storage plugin shared by all S3-compatible providers.
 * Uses the S3 REST API directly via fetch.
 */
class S3CompatiblePlugin implements ProviderPlugin {
    private connection: S3Connection;

    constructor(connection: S3Connection) {
        this.connection = connection;
    }

    async write(bucketName: string, path: string, content: string | Uint8Array): Promise<void> {
        await uploadObject(this.connection, bucketName, path, content);
    }

    async read(bucketName: string, path: string): Promise<string | null> {
        const content = await this.readBuffer(bucketName, path);
        return content === null ? null : new TextDecoder().decode(content);
    }

    async readBuffer(bucketName: string, path: string): Promise<Uint8Array | null> {
        return await downloadObject(this.connection, bucketName, path);
    }

    async delete(bucketName: string, path: string): Promise<void> {
        await deleteObject(this.connection, bucketName, path);
    }

    async move(bucketName: string, oldPath: string, newPath: string): Promise<void> {
        await copyObject(this.connection, bucketName, oldPath, newPath);
        await deleteObject(this.connection, bucketName, oldPath);
    }

    async list(bucketName: string, prefix?: string): Promise<string[]> {
        return await listObjects(this.connection, bucketName, prefix);
    }

    async exists(bucketName: string, path: string): Promise<boolean> {
        return await objectExists(this.connection, bucketName, path);
    }

    async checkAuth(bucketName: string): Promise<boolean> {
        return await authSucceeds(() => checkBucketAccess(this.connection, bucketName));
    }
}

/**
 * Create a plugin instance for an S3-compatible provider.
 * @param config Full bucket configuration
 * @param providerName Name of the provider, used in error messages
 * @param endpoint Where and how to reach the provider
 * @returns A new plugin instance
 */
export function createS3CompatiblePlugin(
    config: BucketConfig,
    providerName: string,
    endpoint: Omit<S3Connection, "credentials">,
): Promise<ProviderPlugin> {
    const credentials = config.credentials as { accessKeyId?: string; secretAccessKey?: string } | undefined;
    if (!credentials?.accessKeyId || !credentials?.secretAccessKey) {
        throw new Error(`Access key and secret key are required for ${providerName} provider`);
    }
    const { accessKeyId, secretAccessKey } = credentials;
    return Promise.resolve(new S3CompatiblePlugin({ ...endpoint, credentials: { accessKeyId, secretAccessKey } }));
}
