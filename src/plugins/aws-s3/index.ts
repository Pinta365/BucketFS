import type { BucketConfig } from "../../bucketConfig.ts";
import type { ProviderPlugin } from "../../plugin.ts";
import { createS3CompatiblePlugin } from "../s3-compatible/plugin.ts";

/**
 * Create an AWS S3 storage plugin instance.
 * @param config Full bucket configuration
 * @returns A new plugin instance
 */
export function createPlugin(config: BucketConfig): Promise<ProviderPlugin> {
    if (!config.region) {
        throw new Error("Region is required for AWS S3 provider");
    }
    return createS3CompatiblePlugin(config, "AWS S3", {
        endpoint: `https://s3.${config.region}.amazonaws.com`,
        region: config.region,
        forcePathStyle: false,
    });
}
