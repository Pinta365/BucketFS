/**
 * Google Cloud Storage JSON API client.
 * Direct REST API calls
 */

import { isNotFound, kindFromStatus, StorageError } from "../../errors.ts";
import type { TokenProvider } from "./auth.ts";

/**
 * GCS API base URL
 */
const GCS_API_BASE = "https://storage.googleapis.com/storage/v1";

/**
 * GCS upload base URL
 */
const GCS_UPLOAD_BASE = "https://storage.googleapis.com/upload/storage/v1";

/**
 * Options for API requests
 */
interface ApiRequestOptions {
    method?: string;
    body?: Uint8Array;
    queryParams?: Record<string, string>;
}

/**
 * Get the URL of a bucket
 */
function bucketUrl(bucketName: string): string {
    return `${GCS_API_BASE}/b/${encodeURIComponent(bucketName)}`;
}

/**
 * Get the URL of an object
 */
function objectUrl(bucketName: string, objectName: string): string {
    return `${bucketUrl(bucketName)}/o/${encodeURIComponent(objectName)}`;
}

/**
 * Make a request to the GCS API.
 */
async function apiRequest(
    tokens: TokenProvider,
    endpoint: string,
    options: ApiRequestOptions = {},
): Promise<Uint8Array> {
    const { method = "GET", body, queryParams = {} } = options;

    const url = new URL(endpoint);
    for (const [key, value] of Object.entries(queryParams)) {
        url.searchParams.set(key, value);
    }

    const headers: Record<string, string> = { "Authorization": `Bearer ${await tokens.getAccessToken()}` };
    if (body) {
        headers["Content-Type"] = "application/octet-stream";
    }

    const response = await fetch(url, { method, headers, body: body as BodyInit | undefined });
    const responseBody = new Uint8Array(await response.arrayBuffer());

    if (!response.ok) {
        const text = new TextDecoder().decode(responseBody);
        let message = text;
        try {
            message = JSON.parse(text).error?.message ?? text;
        } catch {
            // Not all errors are JSON, use the text as it is
        }

        const kind = kindFromStatus(response.status);
        // A missing bucket must not be mistaken for a missing file
        if (kind === "not-found" && !/bucket does not exist/i.test(message)) {
            throw new StorageError(`File not found: ${message}`, kind, response.status);
        }
        throw new StorageError(
            `GCS API error: ${response.status} ${response.statusText} - ${message}`,
            kind === "not-found" ? "other" : kind,
            response.status,
        );
    }

    return responseBody;
}

/**
 * Upload an object to GCS
 */
export async function uploadObject(
    tokens: TokenProvider,
    bucketName: string,
    objectName: string,
    content: string | Uint8Array,
): Promise<void> {
    await apiRequest(tokens, `${GCS_UPLOAD_BASE}/b/${encodeURIComponent(bucketName)}/o`, {
        method: "POST",
        queryParams: { uploadType: "media", name: objectName },
        body: typeof content === "string" ? new TextEncoder().encode(content) : content,
    });
}

/**
 * Download an object from GCS
 */
export async function downloadObject(
    tokens: TokenProvider,
    bucketName: string,
    objectName: string,
): Promise<Uint8Array | null> {
    try {
        return await apiRequest(tokens, objectUrl(bucketName, objectName), { queryParams: { alt: "media" } });
    } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
    }
}

/**
 * Delete an object from GCS
 */
export async function deleteObject(tokens: TokenProvider, bucketName: string, objectName: string): Promise<void> {
    try {
        await apiRequest(tokens, objectUrl(bucketName, objectName), { method: "DELETE" });
    } catch (error) {
        if (!isNotFound(error)) throw error;
    }
}

/**
 * Copy an object in GCS
 */
export async function copyObject(
    tokens: TokenProvider,
    bucketName: string,
    sourceObjectName: string,
    destinationObjectName: string,
): Promise<void> {
    const destination = `/b/${encodeURIComponent(bucketName)}/o/${encodeURIComponent(destinationObjectName)}`;
    await apiRequest(tokens, `${objectUrl(bucketName, sourceObjectName)}/copyTo${destination}`, { method: "POST" });
}

/**
 * List all objects in a bucket
 */
export async function listObjects(tokens: TokenProvider, bucketName: string, prefix?: string): Promise<string[]> {
    const names: string[] = [];
    let pageToken: string | undefined;

    do {
        const queryParams: Record<string, string> = { fields: "items(name),nextPageToken" };
        if (prefix) queryParams["prefix"] = prefix;
        if (pageToken) queryParams["pageToken"] = pageToken;

        const response = await apiRequest(tokens, `${bucketUrl(bucketName)}/o`, { queryParams });
        const page = JSON.parse(new TextDecoder().decode(response)) as {
            items?: Array<{ name: string }>;
            nextPageToken?: string;
        };
        names.push(...(page.items ?? []).map((item) => item.name));
        pageToken = page.nextPageToken;
    } while (pageToken);

    return names;
}

/**
 * Check if an object exists in GCS
 */
export async function objectExists(tokens: TokenProvider, bucketName: string, objectName: string): Promise<boolean> {
    try {
        await apiRequest(tokens, objectUrl(bucketName, objectName), { queryParams: { fields: "name" } });
        return true;
    } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
    }
}

/**
 * Get bucket metadata (for authentication check)
 */
export async function getBucketMetadata(tokens: TokenProvider, bucketName: string): Promise<void> {
    await apiRequest(tokens, bucketUrl(bucketName), { queryParams: { fields: "name" } });
}
