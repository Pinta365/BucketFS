/**
 * Tests of the cloud providers against simulated services, so that they run without accounts.
 */
import { test } from "@cross/test";
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import {
    type BucketConfig,
    checkBucketAuth,
    deleteFile,
    fileExists,
    initBucket,
    listFiles,
    moveFile,
    readBuffer,
    readFile,
    resetBucket,
    writeFile,
} from "../mod.ts";
import { encodeRfc3986, sha256Hex, signRequest } from "../src/plugins/s3-compatible/sigv4.ts";

type Handler = (request: Request, url: URL) => Response | Promise<Response>;

/** Run a test with a fresh bucket, where all requests go to the handler */
async function withService(config: BucketConfig, handler: Handler, run: () => Promise<void>): Promise<void> {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        return await handler(request, new URL(request.url));
    }) as typeof fetch;
    resetBucket();
    try {
        await initBucket(config);
        await run();
    } finally {
        globalThis.fetch = originalFetch;
        resetBucket();
    }
}

const body = async (request: Request) => new Uint8Array(await request.arrayBuffer());
const bytes = (content: Uint8Array) => new Response(content as BodyInit);

const NAMES = [
    "plain.txt",
    "a#b.txt",
    "a?b=c.txt",
    "with space.txt",
    "å/日本.txt",
    "(1)!'*.txt",
    "a&b<c>.txt",
    "50%25+.txt",
];

/** What every cloud provider has to manage */
async function checkFileOperations(): Promise<void> {
    const data = new Uint8Array([0, 255, 128, 10, 13]);
    for (const name of NAMES) {
        await writeFile(name, data);
        assertEquals(await readBuffer(name), data, name);
        assertEquals(await fileExists(name), true, name);
    }
    assertEquals((await listFiles()).sort(), [...NAMES].sort());
    assertEquals(await listFiles("a#"), ["a#b.txt"]);

    await writeFile("empty", "");
    assertEquals(await readFile("empty"), "");
    await deleteFile("empty");

    assertEquals(await fileExists("missing"), false);
    assertEquals(await readFile("missing"), null);
    await deleteFile("missing");
    await assertRejects(() => moveFile("missing", "other"), Error, "File not found");

    for (const name of NAMES) {
        await moveFile(name, `moved/${name}`);
        await moveFile(`moved/${name}`, `moved/${name}`);
        assertEquals(await fileExists(name), false, name);
        assertEquals(await readBuffer(`moved/${name}`), data, name);
    }
    assertEquals(await checkBucketAuth(), true);
}

/** Failures of the service must not look like a missing file or rejected credentials */
async function checkOutage(): Promise<void> {
    await assertRejects(() => fileExists("file"), Error, "503");
    await assertRejects(() => readFile("file"), Error, "503");
    await assertRejects(() => deleteFile("file"), Error, "503");
    await assertRejects(() => listFiles(), Error, "503");
    await assertRejects(() => checkBucketAuth(), Error, "503");
}
const outage: Handler = () => new Response("Unavailable", { status: 503, statusText: "Service Unavailable" });

// ---------- S3 ----------

const s3Credentials = {
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};
const s3: BucketConfig = { provider: "aws-s3", bucketName: "bucket", region: "eu-north-1", credentials: s3Credentials };
const r2: BucketConfig = { provider: "cf-r2", bucketName: "bucket", accountId: "account", credentials: s3Credentials };
const spaces: BucketConfig = { ...s3, provider: "do-spaces", region: "nyc3" };

const escapeXml = (text: string) => text.replace(/[&<>]/g, (char) => `&#${char.charCodeAt(0)};`);
const s3Error = (status: number, code: string) =>
    new Response(`<Error><Code>${code}</Code><Message>${code} message</Message></Error>`, { status });

/** Simulated S3, which lists two files at a time */
function createS3(prefixPath = ""): Handler {
    const objects = new Map<string, Uint8Array>();
    return async (request, url) => {
        const key = decodeURIComponent(url.pathname.slice(prefixPath.length + 1));
        assertEquals(url.pathname, `${prefixPath}/${key.split("/").map(encodeRfc3986).join("/")}`);
        assertStringIncludes(
            request.headers.get("authorization")!,
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/",
        );

        if (request.method === "PUT") {
            const source = request.headers.get("x-amz-copy-source");
            if (!source) {
                objects.set(key, await body(request));
                return new Response();
            }
            const content = objects.get(decodeURIComponent(source).replace("bucket/", ""));
            if (!content) return s3Error(404, "NoSuchKey");
            objects.set(key, content);
            return new Response("<CopyObjectResult><ETag>x</ETag></CopyObjectResult>");
        }
        if (request.method === "DELETE") {
            objects.delete(key);
            return new Response(null, { status: 204 });
        }
        if (request.method === "HEAD") {
            return new Response(null, { status: key === "" || objects.has(key) ? 200 : 404 });
        }
        if (key === "") {
            const prefix = url.searchParams.get("prefix") ?? "";
            const start = Number((url.searchParams.get("continuation-token") ?? "&0").slice(1));
            const keys = [...objects.keys()].filter((name) => name.startsWith(prefix));
            const isTruncated = keys.length > start + 2;
            return new Response(
                `<ListBucketResult><IsTruncated>${isTruncated}</IsTruncated>${
                    keys.slice(start, start + 2).map((name) => `<Contents><Key>${escapeXml(name)}</Key></Contents>`)
                        .join("")
                }${
                    isTruncated
                        ? `<NextContinuationToken>&amp;${start + 2}</NextContinuationToken>`
                        : ""
                }</ListBucketResult>`,
            );
        }
        const content = objects.get(key);
        return content ? bytes(content) : s3Error(404, "NoSuchKey");
    };
}

test("S3: file operations", () => withService(s3, createS3(), checkFileOperations));
test("R2: file operations", () => withService(r2, createS3("/bucket"), checkFileOperations));
test("Spaces: file operations", () => withService(spaces, createS3("/bucket"), checkFileOperations));
test("S3: outage", () => withService(s3, outage, checkOutage));

test("S3: hosts", async () => {
    const hosts: Array<[BucketConfig, string]> = [
        [s3, "https://bucket.s3.eu-north-1.amazonaws.com/file"],
        [{ ...s3, bucketName: "my.bucket" }, "https://s3.eu-north-1.amazonaws.com/my.bucket/file"],
        [r2, "https://account.r2.cloudflarestorage.com/bucket/file"],
        [spaces, "https://nyc3.digitaloceanspaces.com/bucket/file"],
    ];
    for (const [config, expected] of hosts) {
        let requested = "";
        const handler: Handler = (_, url) => {
            requested = url.href;
            return new Response();
        };
        await withService(config, handler, () => writeFile("file", "x"));
        assertEquals(requested, expected);
    }
});

test("S3: the original is kept when a copy fails after the 200 status", async () => {
    for (const response of ["<Error><Code>InternalError</Code><Message>Failed</Message></Error>", ""]) {
        const methods: string[] = [];
        const handler: Handler = (request) => {
            methods.push(request.method);
            return new Response(response);
        };
        await withService(s3, handler, async () => {
            await assertRejects(() => moveFile("a", "b"), Error, "Copy failed");
        });
        assertEquals(methods, ["PUT"]);
    }
});

test("S3: a missing bucket is not a missing file", () =>
    withService(s3, () => s3Error(404, "NoSuchBucket"), async () => {
        await assertRejects(() => readFile("file"), Error, "NoSuchBucket");
        await assertRejects(() => listFiles(), Error, "NoSuchBucket");
        await assertRejects(() => checkBucketAuth(), Error, "404");
    }));

test("S3: rejected credentials", () =>
    withService(s3, () => s3Error(403, "AccessDenied"), async () => {
        assertEquals(await checkBucketAuth(), false);
        await assertRejects(() => fileExists("file"), Error, "403");
    }));

test("S3: a list that can't be continued is an error", () =>
    withService(s3, () => new Response("<IsTruncated>true</IsTruncated><Key>a</Key>"), async () => {
        await assertRejects(() => listFiles(), Error, "incomplete");
    }));

test("SigV4: signatures match the examples in the AWS documentation", async () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
    const host = "https://examplebucket.s3.amazonaws.com";
    const examples: Array<[string, string, Record<string, string>, string, string]> = [
        [
            "GET",
            "/test.txt",
            { Range: "bytes=0-9" },
            "",
            "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
        ],
        [
            "PUT",
            `/${encodeRfc3986("test$file.text")}`,
            { Date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" },
            "Welcome to Amazon S3.",
            "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
        ],
        ["GET", "/?lifecycle", {}, "", "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543"],
        ["GET", "/?max-keys=2&prefix=J", {}, "", "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"],
    ];
    for (const [method, path, headers, content, signature] of examples) {
        const payloadHash = await sha256Hex(new TextEncoder().encode(content));
        const signed = await signRequest(
            { method, url: new URL(host + path), headers, payloadHash },
            s3Credentials,
            "us-east-1",
            "s3",
            new Date("2013-05-24T00:00:00Z"),
        );
        assertStringIncludes(signed.Authorization, `Signature=${signature}`);
    }
});

// ---------- Google Cloud Storage ----------

const TOKEN_HOST = "oauth2.googleapis.com";

async function createGcsConfig(clientEmail: string): Promise<BucketConfig> {
    const { privateKey } = await crypto.subtle.generateKey(
        { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
        true,
        ["sign", "verify"],
    );
    const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey));
    return {
        provider: "gcs",
        bucketName: "bucket",
        projectId: "project",
        credentials: {
            clientEmail,
            privateKey: `-----BEGIN PRIVATE KEY-----\n${
                btoa(String.fromCharCode(...der))
            }\n-----END PRIVATE KEY-----\n`,
        },
    };
}

/** Answers token requests with the email of the account as the token */
async function createToken(request: Request, expiresIn = 3600): Promise<Response> {
    const assertion = new URLSearchParams(await request.text()).get("assertion")!;
    const claims = JSON.parse(atob(assertion.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return Response.json({ access_token: claims.iss, expires_in: expiresIn });
}

/** Simulated GCS, which lists two files at a time */
function createGcs(): Handler {
    const objects = new Map<string, Uint8Array>();
    const notFound = (message = "No such object") => Response.json({ error: { code: 404, message } }, { status: 404 });
    return async (request, url) => {
        if (url.host === TOKEN_HOST) return await createToken(request);
        assertEquals(request.headers.get("authorization"), "Bearer me@example.com");

        if (url.pathname.startsWith("/upload/")) {
            objects.set(url.searchParams.get("name")!, await body(request));
            return Response.json({});
        }
        const [name, target] = url.pathname.replace("/storage/v1/b/bucket", "").split("/copyTo/b/bucket")
            .map((part) => decodeURIComponent(part.replace(/^\/o\/?/, "")));
        const content = objects.get(name);

        if (url.pathname.endsWith("/bucket")) return Response.json({ name: "bucket" });
        if (url.pathname.endsWith("/o")) {
            const start = Number(url.searchParams.get("pageToken") ?? 0);
            const names = [...objects.keys()].filter((key) => key.startsWith(url.searchParams.get("prefix") ?? ""));
            return Response.json({
                items: names.slice(start, start + 2).map((name) => ({ name })),
                nextPageToken: names.length > start + 2 ? String(start + 2) : undefined,
            });
        }
        if (!content) return notFound();
        if (request.method === "DELETE") {
            objects.delete(name);
            return new Response(null, { status: 204 });
        }
        if (request.method === "POST") {
            objects.set(target, content);
            return Response.json({});
        }
        return url.searchParams.get("alt") === "media" ? bytes(content) : Response.json({ name });
    };
}

test("GCS: file operations", async () => {
    await withService(await createGcsConfig("me@example.com"), createGcs(), checkFileOperations);
});

test("GCS: outage", async () => {
    const config = await createGcsConfig("me@example.com");
    const handler: Handler = (request, url) => url.host === TOKEN_HOST ? createToken(request) : outage(request, url);
    await withService(config, handler, checkOutage);
    await withService(config, outage, checkOutage);
});

test("GCS: a missing bucket is not a missing file", async () => {
    const handler: Handler = (request, url) =>
        url.host === TOKEN_HOST
            ? createToken(request)
            : new Response("The specified bucket does not exist.", { status: 404 });
    await withService(await createGcsConfig("me@example.com"), handler, async () => {
        await assertRejects(() => readFile("file"), Error, "bucket does not exist");
        await assertRejects(() => checkBucketAuth(), Error, "bucket does not exist");
    });
});

test("GCS: rejected credentials", async () => {
    const handler: Handler = () => Response.json({ error: "invalid_grant" }, { status: 400 });
    await withService(await createGcsConfig("me@example.com"), handler, async () => {
        assertEquals(await checkBucketAuth(), false);
    });
});

test("GCS: every account uses its own token", async () => {
    const used: string[] = [];
    let tokenRequests = 0;
    const handler: Handler = (request, url) => {
        if (url.host === TOKEN_HOST) {
            tokenRequests++;
            return createToken(request);
        }
        used.push(request.headers.get("authorization")!);
        return Response.json({});
    };
    await withService(await createGcsConfig("one"), handler, async () => {
        await initBucket(await createGcsConfig("two"), "second");
        await Promise.all([writeFile("a", ""), writeFile("b", "")]);
        await writeFile("c", "", "second");
    });
    assertEquals(used, ["Bearer one", "Bearer one", "Bearer two"]);
    assertEquals(tokenRequests, 2);
});

test("GCS: expired and failed tokens are requested again", async () => {
    let tokenRequests = 0;
    const handler: Handler = (request, url) => {
        if (url.host !== TOKEN_HOST) return Response.json({});
        tokenRequests++;
        return tokenRequests === 1 ? outage(request, url) : createToken(request, tokenRequests === 2 ? 30 : 3600);
    };
    await withService(await createGcsConfig("me"), handler, async () => {
        await assertRejects(() => writeFile("a", ""), Error, "503");
        await writeFile("a", "");
        await writeFile("a", "");
        await writeFile("a", "");
    });
    assertEquals(tokenRequests, 3);
});

// ---------- Dropbox ----------

const dropbox: BucketConfig = { provider: "dropbox", bucketName: "My/Bucket", credentials: { accessToken: "token" } };

/** Simulated Dropbox, which ignores case, displays the folder in lower case and lists two files at a time */
function createDropbox(files: Map<string, Uint8Array>): Handler {
    const fail = (error: unknown) => Response.json({ error, error_summary: "not_found/" }, { status: 409 });
    const isFolder = (path: string) => [...files.keys()].some((file) => file.startsWith(`${path}/`));
    return async (request, url) => {
        const header = request.headers.get("dropbox-api-arg");
        if (url.pathname.endsWith("/get_current_account")) return Response.json({});
        const arg = JSON.parse(header ?? await request.text());
        const path = (arg.path ?? arg.from_path ?? "").replace("/My/Bucket", "/my/bucket");
        const content = files.get(path);

        switch (url.pathname.replace("/2/files/", "")) {
            case "upload":
                files.set(path, await body(request));
                return Response.json({});
            case "download":
                return content ? bytes(content) : fail({ ".tag": "path", path: { ".tag": "not_found" } });
            case "get_metadata":
                if (isFolder(path)) return Response.json({ ".tag": "folder" });
                return content
                    ? Response.json({ ".tag": "file" })
                    : fail({ ".tag": "path", path: { ".tag": "not_found" } });
            case "delete_v2":
                if (!content && !isFolder(path)) {
                    return fail({ ".tag": "path_lookup", path_lookup: { ".tag": "not_found" } });
                }
                for (const file of [...files.keys()]) if (`${file}/`.startsWith(`${path}/`)) files.delete(file);
                return Response.json({});
            case "move_v2":
                if (!content) return fail({ ".tag": "from_lookup", from_lookup: { ".tag": "not_found" } });
                files.delete(path);
                files.set(arg.to_path.replace("/My/Bucket", "/my/bucket"), content);
                return Response.json({});
            case "list_folder":
            case "list_folder/continue": {
                const [folder, start] = arg.cursor ? JSON.parse(arg.cursor) : [path, 0];
                if (!isFolder(folder)) return fail({ ".tag": "path", path: { ".tag": "not_found" } });
                const found = [...files.keys()].filter((file) => file.startsWith(`${folder}/`));
                return Response.json({
                    entries: found.slice(start, start + 2).map((file) => ({ ".tag": "file", path_display: file })),
                    has_more: found.length > start + 2,
                    cursor: JSON.stringify([folder, start + 2]),
                });
            }
        }
        throw new Error(`Unexpected request ${url}`);
    };
}

test("Dropbox: file operations", () => withService(dropbox, createDropbox(new Map()), checkFileOperations));
test("Dropbox: outage", () => withService(dropbox, outage, checkOutage));

test("Dropbox: deleteFile doesn't delete folders", async () => {
    const files = new Map([["/my/bucket/folder/file", new Uint8Array(1)]]);
    await withService(dropbox, createDropbox(files), () => deleteFile("folder"));
    assertEquals(files.size, 1);
});

test("Dropbox: other path errors are not a missing file", () => {
    const error = { ".tag": "path", path: { ".tag": "restricted_content" } };
    const handler: Handler = () => Response.json({ error, error_summary: "path/restricted_content/" }, { status: 409 });
    return withService(dropbox, handler, async () => {
        await assertRejects(() => readFile("file"), Error, "restricted_content");
    });
});

test("Dropbox: rejected credentials", async () => {
    const responses: Array<() => Response> = [
        () => Response.json({ error: { ".tag": "expired_access_token" } }, { status: 401 }),
        () => new Response("The given OAuth 2 access token is malformed.", { status: 400 }),
    ];
    for (const respond of responses) {
        await withService(dropbox, respond, async () => assert(!(await checkBucketAuth())));
    }
});
