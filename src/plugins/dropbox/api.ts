/**
 * Dropbox API client for direct REST API calls.
 */

import { kindFromStatus, StorageError, type StorageErrorKind } from "../../errors.ts";

/**
 * API endpoint constants
 */
export const API_ENDPOINTS = {
    FILES_UPLOAD: "https://content.dropboxapi.com/2/files/upload",
    FILES_DOWNLOAD: "https://content.dropboxapi.com/2/files/download",
    FILES_DELETE: "https://api.dropboxapi.com/2/files/delete_v2",
    FILES_MOVE: "https://api.dropboxapi.com/2/files/move_v2",
    FILES_LIST_FOLDER: "https://api.dropboxapi.com/2/files/list_folder",
    FILES_LIST_FOLDER_CONTINUE: "https://api.dropboxapi.com/2/files/list_folder/continue",
    FILES_GET_METADATA: "https://api.dropboxapi.com/2/files/get_metadata",
    USERS_GET_CURRENT_ACCOUNT: "https://api.dropboxapi.com/2/users/get_current_account",
} as const;

/**
 * Options for API requests
 */
export interface ApiRequestOptions {
    method?: string;
    body?: BodyInit;
    apiArg?: unknown;
}

/**
 * Error details in a Dropbox response, for example
 * `{ ".tag": "path_lookup", "path_lookup": { ".tag": "not_found" } }`
 */
interface DropboxErrorDetails {
    ".tag"?: string;
    [key: string]: unknown;
}

/**
 * Serialize a value to JSON that is safe to send in a HTTP header, which can't hold all characters
 */
function toHeaderJson(value: unknown): string {
    return JSON.stringify(value).replace(
        /[\u007f-\uffff]/g,
        (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
}

/**
 * Find out what kind of failure an error response is about
 */
function getErrorKind(status: number, details: DropboxErrorDetails | undefined, text: string): StorageErrorKind {
    const tag = details?.[".tag"];
    const reason = tag ? (details?.[tag] as DropboxErrorDetails | undefined)?.[".tag"] : undefined;
    if (tag === "not_found" || reason === "not_found") {
        return "not-found";
    }
    // A malformed token gives a 400 with a plain text message
    if (status === 400 && text.includes("access token")) {
        return "unauthorized";
    }
    const kind = kindFromStatus(status);
    return kind === "not-found" ? "other" : kind;
}

/**
 * Make a request to the Dropbox API.
 * @param accessToken The Dropbox access token
 * @param endpoint The API endpoint URL
 * @param options Request options
 * @returns The response data
 */
export async function apiRequest<T>(
    accessToken: string,
    endpoint: string,
    options: ApiRequestOptions = {},
): Promise<T> {
    const { method = "POST", body, apiArg } = options;

    const headers: Record<string, string> = {
        "Authorization": `Bearer ${accessToken}`,
    };

    let requestBody: BodyInit | undefined;

    if (endpoint.includes("content.dropboxapi.com")) {
        headers["Content-Type"] = "application/octet-stream";
        if (!apiArg) {
            throw new Error("Dropbox content endpoints require apiArg parameter");
        }
        headers["Dropbox-API-Arg"] = toHeaderJson(apiArg);
        requestBody = body;
    } else {
        if (apiArg !== undefined && apiArg !== null) {
            headers["Content-Type"] = "application/json";
            requestBody = JSON.stringify(apiArg);
        } else {
            requestBody = undefined;
        }
    }

    const response = await fetch(endpoint, {
        method,
        headers,
        body: requestBody,
    });

    if (!response.ok) {
        const errorText = await response.text();
        let error: { error?: DropboxErrorDetails; error_summary?: string } = {};
        try {
            error = JSON.parse(errorText);
        } catch {
            // Not all errors are JSON, use the text as it is
        }

        const summary = error.error_summary || errorText;
        const kind = getErrorKind(response.status, error.error, errorText);
        throw new StorageError(
            kind === "not-found"
                ? `File not found: ${summary}`
                : `Dropbox API error: ${response.status} ${response.statusText} - ${summary}`,
            kind,
            response.status,
        );
    }

    if (endpoint.includes("content.dropboxapi.com") && endpoint.includes("/download")) {
        const apiArgHeader = response.headers.get("dropbox-api-result");
        if (apiArgHeader) {
            const metadata = JSON.parse(apiArgHeader) as T;
            const content = await response.arrayBuffer();
            return { ...metadata, fileBinary: new Uint8Array(content) } as T;
        }
        const content = await response.arrayBuffer();
        return { fileBinary: new Uint8Array(content) } as T;
    }

    if (response.status === 204 || !response.body) {
        return {} as T;
    }

    return await response.json() as T;
}
