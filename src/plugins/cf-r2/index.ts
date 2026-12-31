import type { BucketConfig } from "../../bucketConfig.ts";
import type { ProviderPlugin } from "../../plugin.ts";
import { createS3CompatiblePlugin } from "../s3-compatible/plugin.ts";

/**
 * Create a Cloudflare R2 storage plugin instance.
 * @param config Full bucket configuration
 * @returns A new plugin instance
 */
export function createPlugin(config: BucketConfig): Promise<ProviderPlugin> {
    if (!config.accountId) {
        throw new Error("Account ID is required for Cloudflare R2 provider");
    }
    return createS3CompatiblePlugin(config, "Cloudflare R2", {
        endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
        region: "auto",
        forcePathStyle: true,
    });
}
