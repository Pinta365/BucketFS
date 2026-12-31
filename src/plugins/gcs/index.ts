import type { BucketConfig } from "../../bucketConfig.ts";
import { authSucceeds } from "../../errors.ts";
import type { ProviderPlugin } from "../../plugin.ts";
import {
    copyObject,
    deleteObject,
    downloadObject,
    getBucketMetadata,
    listObjects,
    objectExists,
    uploadObject,
} from "./api.ts";
import { type ServiceAccountCredentials, TokenProvider } from "./auth.ts";

/**
 * Google Cloud Storage plugin implementation.
 * Uses GCS JSON API directly via fetch
 */
class GCSPlugin implements ProviderPlugin {
    private tokens: TokenProvider;

    constructor(credentials: ServiceAccountCredentials) {
        this.tokens = new TokenProvider(credentials);
    }

    async write(bucketName: string, path: string, content: string | Uint8Array): Promise<void> {
        await uploadObject(this.tokens, bucketName, path, content);
    }

    async read(bucketName: string, path: string): Promise<string | null> {
        const content = await this.readBuffer(bucketName, path);
        return content === null ? null : new TextDecoder().decode(content);
    }

    async readBuffer(bucketName: string, path: string): Promise<Uint8Array | null> {
        return await downloadObject(this.tokens, bucketName, path);
    }

    async delete(bucketName: string, path: string): Promise<void> {
        await deleteObject(this.tokens, bucketName, path);
    }

    async move(bucketName: string, oldPath: string, newPath: string): Promise<void> {
        await copyObject(this.tokens, bucketName, oldPath, newPath);
        await deleteObject(this.tokens, bucketName, oldPath);
    }

    async list(bucketName: string, prefix?: string): Promise<string[]> {
        return await listObjects(this.tokens, bucketName, prefix);
    }

    async exists(bucketName: string, path: string): Promise<boolean> {
        return await objectExists(this.tokens, bucketName, path);
    }

    async checkAuth(bucketName: string): Promise<boolean> {
        return await authSucceeds(() => getBucketMetadata(this.tokens, bucketName));
    }
}

/**
 * Create a Google Cloud Storage plugin instance.
 * @param config Full bucket configuration
 * @returns A new GCSPlugin instance
 */
export function createPlugin(config: BucketConfig): Promise<ProviderPlugin> {
    if (!config.projectId) {
        throw new Error("Project ID is required for Google Cloud Storage provider");
    }
    const credentials = config.credentials as { clientEmail?: string; privateKey?: string; scope?: string } | undefined;
    if (!credentials?.clientEmail || !credentials?.privateKey) {
        throw new Error("Client email and private key are required for Google Cloud Storage provider");
    }

    const serviceAccountCredentials: ServiceAccountCredentials = {
        clientEmail: credentials.clientEmail,
        privateKey: credentials.privateKey,
        scope: credentials.scope,
    };

    return Promise.resolve(new GCSPlugin(serviceAccountCredentials));
}
