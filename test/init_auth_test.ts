/**
 * To enable/disable provider tests, set the following environment variables to '1', 'true', or 'yes':
 *   TEST_GCS, TEST_S3, TEST_R2, TEST_DO, TEST_DROPBOX
 * If the variable is not set, the default value below is used.
 */
import { test } from "@cross/test";
import "@cross/env/load";
import { getEnv, requireEnv } from "@cross/env";
import { checkBucketAuth, initBucket, resetBucket } from "../mod.ts";

function envFlag(name: string, fallback: boolean): boolean {
    const val = getEnv(name);
    if (val === undefined) return fallback;
    return ["1", "true", "yes"].includes(val.toLowerCase());
}

const TEST_GCS = envFlag("TEST_GCS", false);
const TEST_S3 = envFlag("TEST_S3", false);
const TEST_R2 = envFlag("TEST_R2", false);
const TEST_DO = envFlag("TEST_DO", false);
const TEST_DROPBOX = envFlag("TEST_DROPBOX", false);

if (TEST_GCS) {
    test("BucketFS initBucket and authentication: Google Cloud Storage", async () => {
        await initBucket({
            provider: "gcs",
            bucketName: requireEnv("GCS_BUCKET_NAME"),
            projectId: requireEnv("GCS_PROJECT_ID"),
            credentials: {
                clientEmail: requireEnv("GCS_CLIENT_EMAIL"),
                privateKey: requireEnv("GCS_PRIVATE_KEY").replace(/\\n/g, "\n"),
            },
        });
        const ok = await checkBucketAuth();
        if (!ok) throw new Error("Authentication failed for GCS");
        resetBucket();
    });
}

if (TEST_S3) {
    test("BucketFS initBucket and authentication: AWS S3", async () => {
        await initBucket({
            provider: "aws-s3",
            bucketName: requireEnv("S3_BUCKET_NAME"),
            region: requireEnv("S3_REGION"),
            credentials: {
                accessKeyId: requireEnv("S3_ACCESS_KEY_ID"),
                secretAccessKey: requireEnv("S3_SECRET_ACCESS_KEY"),
            },
        });
        const ok = await checkBucketAuth();
        if (!ok) throw new Error("Authentication failed for AWS S3");
        resetBucket();
    });
}

if (TEST_R2) {
    test("BucketFS initBucket and authentication: Cloudflare R2", async () => {
        await initBucket({
            provider: "cf-r2",
            bucketName: requireEnv("R2_BUCKET_NAME"),
            accountId: requireEnv("R2_ACCOUNT_ID"),
            credentials: {
                accessKeyId: requireEnv("R2_ACCESS_KEY_ID"),
                secretAccessKey: requireEnv("R2_SECRET_ACCESS_KEY"),
            },
        });
        const ok = await checkBucketAuth();
        if (!ok) throw new Error("Authentication failed for Cloudflare R2");
        resetBucket();
    });
}

if (TEST_DO) {
    test("BucketFS initBucket and authentication: DigitalOcean Spaces", async () => {
        await initBucket({
            provider: "do-spaces",
            bucketName: requireEnv("DO_SPACES_BUCKET_NAME"),
            region: requireEnv("DO_SPACES_REGION"),
            credentials: {
                accessKeyId: requireEnv("DO_SPACES_ACCESS_KEY_ID"),
                secretAccessKey: requireEnv("DO_SPACES_SECRET_ACCESS_KEY"),
            },
        });
        const ok = await checkBucketAuth();
        if (!ok) throw new Error("Authentication failed for DigitalOcean Spaces");
        resetBucket();
    });
}

if (TEST_DROPBOX) {
    test("BucketFS initBucket and authentication: Dropbox", async () => {
        await initBucket({
            provider: "dropbox",
            bucketName: requireEnv("DROPBOX_BUCKET_NAME"),
            credentials: {
                accessToken: requireEnv("DROPBOX_ACCESS_TOKEN"),
            },
        });
        const ok = await checkBucketAuth();
        if (!ok) throw new Error("Authentication failed for Dropbox");
        resetBucket();
    });
}
