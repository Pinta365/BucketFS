/**
 * Google Cloud Storage OAuth 2.0 authentication.
 * Uses Web Crypto API for JWT signing - runtime agnostic.
 */

import { StorageError } from "../../errors.ts";

/**
 * Service account credentials
 */
export interface ServiceAccountCredentials {
    clientEmail: string;
    privateKey: string;
    scope?: string;
}

/**
 * Cached access token with expiration
 */
interface CachedToken {
    accessToken: string;
    expiresAt: number;
}

/**
 * OAuth 2.0 token endpoint
 */
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

/**
 * GCS API scopes
 * - devstorage.read_write: Read and write access to objects and buckets
 * - devstorage.full_control: Full control (read, write, delete, list, etc.)
 *
 * Note: Actual permissions are controlled by IAM roles assigned to the service account.
 * The scope only determines what the token can request, but IAM enforces what's allowed.
 */
const DEFAULT_GCS_SCOPE = "https://www.googleapis.com/auth/devstorage.read_write";

/**
 * Base64 URL encode (without padding)
 */
function base64UrlEncode(data: Uint8Array): string {
    const base64 = btoa(String.fromCharCode(...data));
    return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

/**
 * Create JWT header
 */
function createJWTHeader(): string {
    return base64UrlEncode(
        new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })),
    );
}

/**
 * Create JWT claims
 */
function createJWTClaims(clientEmail: string, scope: string): string {
    const now = Math.floor(Date.now() / 1000);
    const claims = {
        iss: clientEmail,
        scope: scope,
        aud: TOKEN_ENDPOINT,
        exp: now + 3600, // 1 hour
        iat: now,
    };
    return base64UrlEncode(new TextEncoder().encode(JSON.stringify(claims)));
}

/**
 * Import private key for signing
 */
async function importPrivateKey(privateKeyPem: string): Promise<CryptoKey> {
    // Remove PEM headers and whitespace
    const pemHeader = "-----BEGIN PRIVATE KEY-----";
    const pemFooter = "-----END PRIVATE KEY-----";
    const pemContents = privateKeyPem
        .replace(pemHeader, "")
        .replace(pemFooter, "")
        .replace(/\s/g, "");

    // Decode base64
    const binaryDer = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));

    // Import key
    return await crypto.subtle.importKey(
        "pkcs8",
        binaryDer,
        {
            name: "RSASSA-PKCS1-v1_5",
            hash: "SHA-256",
        },
        false,
        ["sign"],
    );
}

/**
 * Sign JWT with private key
 */
async function signJWT(header: string, claims: string, privateKey: CryptoKey): Promise<string> {
    const unsignedToken = `${header}.${claims}`;
    const data = new TextEncoder().encode(unsignedToken);

    const signature = await crypto.subtle.sign(
        {
            name: "RSASSA-PKCS1-v1_5",
        },
        privateKey,
        data,
    );

    const signatureB64 = base64UrlEncode(new Uint8Array(signature));
    return `${unsignedToken}.${signatureB64}`;
}

/**
 * Exchange JWT for access token
 */
async function exchangeJWTForToken(jwt: string): Promise<CachedToken> {
    const response = await fetch(TOKEN_ENDPOINT, {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
            grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            assertion: jwt,
        }),
    });

    if (!response.ok) {
        const errorText = await response.text();
        const isRejected = response.status === 401 || errorText.includes("invalid_grant");
        throw new StorageError(
            `Failed to get access token: ${response.status} ${response.statusText} - ${errorText}`,
            isRejected ? "unauthorized" : "other",
            response.status,
        );
    }

    const data = await response.json() as { access_token: string; expires_in: number };
    return { accessToken: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
}

/**
 * Provides access tokens for one service account.
 * Tokens are reused until they are about to expire.
 */
export class TokenProvider {
    private credentials: ServiceAccountCredentials;
    private token: Promise<CachedToken> | null = null;

    constructor(credentials: ServiceAccountCredentials) {
        this.credentials = credentials;
    }

    /**
     * Get a valid access token. Simultaneous calls share the same token request.
     */
    async getAccessToken(): Promise<string> {
        const current = this.token;
        if (current) {
            const { accessToken, expiresAt } = await current;
            // Use the token if it has more than 1 minute left
            if (expiresAt > Date.now() + 60000) {
                return accessToken;
            }
        }

        // Another call may have started a new request while this one was waiting
        if (this.token === current) {
            const request = this.requestToken();
            this.token = request;
            request.catch(() => {
                if (this.token === request) this.token = null;
            });
        }
        return (await this.token!).accessToken;
    }

    private async requestToken(): Promise<CachedToken> {
        const { clientEmail, privateKey, scope = DEFAULT_GCS_SCOPE } = this.credentials;
        const key = await importPrivateKey(privateKey);
        return await exchangeJWTForToken(await signJWT(createJWTHeader(), createJWTClaims(clientEmail, scope), key));
    }
}
