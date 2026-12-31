/**
 * AWS Signature Version 4 (SigV4) signing implementation.
 * Uses Web Crypto API for HMAC-SHA256 - runtime agnostic.
 */

/**
 * AWS credentials
 */
export interface AWSCredentials {
    accessKeyId: string;
    secretAccessKey: string;
}

/**
 * Request to sign
 */
export interface RequestToSign {
    method: string;
    /** The URL, where the path must be encoded with `encodeRfc3986` */
    url: URL;
    headers: Record<string, string>;
    /** Hex encoded SHA-256 hash of the body */
    payloadHash: string;
}

/**
 * Percent-encode everything except the unreserved characters of RFC 3986, as SigV4 requires.
 * `encodeURIComponent` leaves a few more characters as they are.
 */
export function encodeRfc3986(value: string): string {
    return encodeURIComponent(value).replace(
        /[!'()*]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );
}

/**
 * Hash data using SHA-256
 * @returns The hex encoded hash
 */
export async function sha256Hex(data: Uint8Array): Promise<string> {
    return hexEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", data as BufferSource)));
}

/**
 * Create HMAC-SHA256 signature
 */
async function hmacSha256(key: Uint8Array, data: string): Promise<Uint8Array> {
    const cryptoKey = await crypto.subtle.importKey(
        "raw",
        key as BufferSource,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
    );
    return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(data)));
}

/**
 * Hex encode bytes
 */
function hexEncode(bytes: Uint8Array): string {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Compare by code unit, SigV4 requires an order that doesn't depend on the locale
 */
function compare(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Create canonical query string
 */
function createCanonicalQueryString(url: URL): string {
    return Array.from(url.searchParams, ([name, value]) => [encodeRfc3986(name), encodeRfc3986(value)])
        .sort((a, b) => compare(a[0], b[0]) || compare(a[1], b[1]))
        .map(([name, value]) => `${name}=${value}`)
        .join("&");
}

/**
 * Sign a request using AWS Signature Version 4
 * @returns The headers to send, including the signature
 */
export async function signRequest(
    request: RequestToSign,
    credentials: AWSCredentials,
    region: string,
    service: string = "s3",
    now: Date = new Date(),
): Promise<Record<string, string>> {
    // For example 20250131T235959Z
    const dateTime = now.toISOString().replace(/[-:]|\.\d+/g, "");
    const date = dateTime.slice(0, 8);

    const headers: Record<string, string> = {
        ...request.headers,
        "x-amz-content-sha256": request.payloadHash,
        "x-amz-date": dateTime,
    };

    // The host is signed but not returned, since fetch sets it from the URL
    const canonicalHeaders = Object.entries({ ...headers, host: request.url.host })
        .map(([name, value]) => [name.toLowerCase(), value.trim().replace(/\s+/g, " ")])
        .sort((a, b) => compare(a[0], b[0]));
    const signedHeaders = canonicalHeaders.map(([name]) => name).join(";");

    const canonicalRequest = [
        request.method,
        // S3 expects the path as it is sent, without a second round of encoding
        request.url.pathname,
        createCanonicalQueryString(request.url),
        ...canonicalHeaders.map(([name, value]) => `${name}:${value}`),
        "",
        signedHeaders,
        request.payloadHash,
    ].join("\n");

    const credentialScope = `${date}/${region}/${service}/aws4_request`;
    const stringToSign = [
        "AWS4-HMAC-SHA256",
        dateTime,
        credentialScope,
        await sha256Hex(new TextEncoder().encode(canonicalRequest)),
    ].join("\n");

    let key: Uint8Array = new TextEncoder().encode(`AWS4${credentials.secretAccessKey}`);
    for (const part of [date, region, service, "aws4_request"]) {
        key = await hmacSha256(key, part);
    }
    const signature = hexEncode(await hmacSha256(key, stringToSign));

    return {
        ...headers,
        Authorization:
            `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
}
