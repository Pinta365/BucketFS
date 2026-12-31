import type { BucketConfig } from "../../bucketConfig.ts";
import type { ProviderPlugin } from "../../plugin.ts";
import { createS3CompatiblePlugin } from "../s3-compatible/plugin.ts";

/**
 * Create a DigitalOcean Spaces storage plugin instance.
 * @param config Full bucket configuration
 * @returns A new plugin instance
 */
export function createPlugin(config: BucketConfig): Promise<ProviderPlugin> {
    if (!config.region) {
        throw new Error("Region is required for DigitalOcean Spaces provider");
    }
    return createS3CompatiblePlugin(config, "DigitalOcean Spaces", {
        endpoint: `https://${config.region}.digitaloceanspaces.com`,
        region: config.region,
        forcePathStyle: true,
    });
}
