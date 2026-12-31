/**
 * S3-compatible REST API client.
 * Direct HTTP calls
 * Works with AWS S3, Cloudflare R2, and DigitalOcean Spaces.
 */

import { isNotFound, kindFromStatus, StorageError } from "../../errors.ts";
import { type AWSCredentials, encodeRfc3986, sha256Hex, signRequest } from "./sigv4.ts";

/**
 * Where and how to reach an S3-compatible service
 */
export interface S3Connection {
    endpoint: string;
    region: string;
    credentials: AWSCredentials;
    forcePathStyle?: boolean;
}

/**
 * Options for S3 API requests
 */
interface S3RequestOptions {
    method: string;
    /** Object key, left out for requests on the bucket itself */
    key?: string;
    body?: Uint8Array;
    headers?: Record<string, string>;
    queryParams?: Record<string, string>;
}

/**
 * Encode an object key for use in a URL, keeping the slashes
 */
function encodeKey(key: string): string {
    return key.split("/").map(encodeRfc3986).join("/");
}

/**
 * Get the decoded text of all elements with the given name.
 * Enough for the flat elements that are read here, saves a dependency on an XML parser.
 */
function xmlValues(xml: string, element: string): string[] {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    return Array.from(
        xml.matchAll(new RegExp(`<${element}>([\\s\\S]*?)</${element}>`, "g")),
        (match) =>
            match[1].replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex, decimal, name) => {
                if (name) return named[name.toLowerCase()];
                return String.fromCodePoint(hex ? parseInt(hex, 16) : parseInt(decimal, 10));
            }),
    );
}

/**
 * Build the error for a failed request
 */
function createError(status: number, statusText: string, body: string, isObjectHead: boolean): StorageError {
    const code = xmlValues(body, "Code")[0];
    const message = xmlValues(body, "Message")[0] ?? body;

    // Responses to HEAD have no body, so a missing object can't be told apart from a missing bucket
    if (code === "NoSuchKey" || (status === 404 && isObjectHead)) {
        return new StorageError(`File not found: ${message || "Not Found"}`, "not-found", status);
    }

    const kind = kindFromStatus(status);
    return new StorageError(
        `S3-compatible API error: ${status} ${statusText}${code ? ` [${code}]` : ""} - ${message}`,
        // Other 404 responses are about the bucket, which must not be mistaken for a missing file
        kind === "not-found" ? "other" : kind,
        status,
    );
}

/**
 * Make a signed request to S3-compatible API
 */
async function s3Request(
    connection: S3Connection,
    bucketName: string,
    options: S3RequestOptions,
): Promise<Uint8Array> {
    const { method, key, body, headers = {}, queryParams = {} } = options;
    const encodedKey = encodeKey(key ?? "");

    let url: URL;
    // Bucket names with dots don't match the wildcard certificate of virtual-hosted-style URLs
    if (connection.forcePathStyle || bucketName.includes(".")) {
        // Path-style: https://s3.amazonaws.com/bucket/key
        url = new URL(`${connection.endpoint}/${bucketName}/${encodedKey}`);
    } else {
        // Virtual-hosted-style: https://bucket.s3.region.amazonaws.com/key
        url = new URL(`${connection.endpoint}/${encodedKey}`);
        url.hostname = `${bucketName}.${url.hostname}`;
    }

    // Not set through searchParams, which encodes spaces as "+"
    url.search = Object.entries(queryParams)
        .map(([name, value]) => `${encodeRfc3986(name)}=${encodeRfc3986(value)}`)
        .join("&");

    const signedHeaders = await signRequest(
        {
            method,
            url,
            headers,
            payloadHash: await sha256Hex(body ?? new Uint8Array()),
        },
        connection.credentials,
        connection.region,
        "s3",
    );

    const response = await fetch(url, {
        method,
        headers: signedHeaders,
        body: body as BodyInit | undefined,
    });
    const responseBody = new Uint8Array(await response.arrayBuffer());

    if (!response.ok) {
        throw createError(
            response.status,
            response.statusText,
            new TextDecoder().decode(responseBody),
            method === "HEAD" && key !== undefined,
        );
    }

    return responseBody;
}

/**
 * Upload an object to S3-compatible storage
 */
export async function uploadObject(
    connection: S3Connection,
    bucketName: string,
    key: string,
    content: string | Uint8Array,
): Promise<void> {
    const body = typeof content === "string" ? new TextEncoder().encode(content) : content;
    await s3Request(connection, bucketName, { method: "PUT", key, body });
}

/**
 * Download an object from S3-compatible storage
 */
export async function downloadObject(
    connection: S3Connection,
    bucketName: string,
    key: string,
): Promise<Uint8Array | null> {
    try {
        return await s3Request(connection, bucketName, { method: "GET", key });
    } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
    }
}

/**
 * Delete an object from S3-compatible storage
 */
export async function deleteObject(connection: S3Connection, bucketName: string, key: string): Promise<void> {
    try {
        await s3Request(connection, bucketName, { method: "DELETE", key });
    } catch (error) {
        if (!isNotFound(error)) throw error;
    }
}

/**
 * Copy an object in S3-compatible storage
 */
export async function copyObject(
    connection: S3Connection,
    bucketName: string,
    sourceKey: string,
    destinationKey: string,
): Promise<void> {
    const response = await s3Request(connection, bucketName, {
        method: "PUT",
        key: destinationKey,
        headers: { "x-amz-copy-source": `${bucketName}/${encodeKey(sourceKey)}` },
    });

    // A copy can fail after the 200 status is sent, the outcome is only known from the body
    const body = new TextDecoder().decode(response);
    if (!body.includes("</CopyObjectResult>")) {
        const code = xmlValues(body, "Code")[0];
        const message = xmlValues(body, "Message")[0] ?? "The response doesn't confirm the copy";
        throw new StorageError(`S3-compatible API error: Copy failed${code ? ` [${code}]` : ""} - ${message}`);
    }
}

/**
 * List all objects in a bucket
 */
export async function listObjects(
    connection: S3Connection,
    bucketName: string,
    prefix?: string,
): Promise<string[]> {
    const keys: string[] = [];
    let continuationToken: string | undefined;

    do {
        const queryParams: Record<string, string> = { "list-type": "2" };
        if (prefix) queryParams["prefix"] = prefix;
        if (continuationToken) queryParams["continuation-token"] = continuationToken;

        const page = new TextDecoder().decode(await s3Request(connection, bucketName, { method: "GET", queryParams }));
        keys.push(...xmlValues(page, "Key"));

        const isTruncated = xmlValues(page, "IsTruncated")[0] === "true";
        const nextToken = isTruncated ? xmlValues(page, "NextContinuationToken")[0] : undefined;
        if (isTruncated && (!nextToken || nextToken === continuationToken)) {
            throw new StorageError("S3-compatible API error: The file list is incomplete and can't be continued");
        }
        continuationToken = nextToken;
    } while (continuationToken);

    return keys;
}

/**
 * Check if an object exists
 */
export async function objectExists(connection: S3Connection, bucketName: string, key: string): Promise<boolean> {
    try {
        await s3Request(connection, bucketName, { method: "HEAD", key });
        return true;
    } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
    }
}

/**
 * Check bucket access, throws if the bucket can't be accessed
 */
export async function checkBucketAccess(connection: S3Connection, bucketName: string): Promise<void> {
    await s3Request(connection, bucketName, { method: "HEAD" });
}
