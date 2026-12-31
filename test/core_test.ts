/**
 * Tests of what all providers have in common: paths, bucket instances and the cache.
 */
import { test } from "@cross/test";
import { assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import {
    type BucketConfig,
    deleteFile,
    fileExists,
    getBucket,
    getCacheStats,
    initBucket,
    listFiles,
    moveFile,
    readBuffer,
    readFile,
    resetBucket,
    StorageError,
    writeFile,
} from "../mod.ts";
import { Cache } from "../src/cache.ts";

const memory: BucketConfig = { provider: "memory", bucketName: "bucket" };

/** A test that starts without buckets and leaves none behind, since some runtimes run all files in one process */
function isolatedTest(name: string, run: () => void | Promise<void>): void {
    test(name, async () => {
        resetBucket();
        try {
            await run();
        } finally {
            resetBucket();
        }
    });
}

isolatedTest("Paths that are empty or contain dot segments are rejected", async () => {
    await initBucket(memory);
    for (const path of ["", "/", "//", "..", "../a", "a/../b", "a/..", "./a", "a/./b"]) {
        await assertRejects(() => writeFile(path, "x"), StorageError, "Invalid path");
        await assertRejects(() => readFile(path), StorageError, "Invalid path");
        await assertRejects(() => deleteFile(path), StorageError, "Invalid path");
        await assertRejects(() => fileExists(path), StorageError, "Invalid path");
        await assertRejects(() => moveFile("a", path), StorageError, "Invalid path");
    }
    for (const path of ["..a", "a..", "...", ".hidden", "a/.b"]) {
        await writeFile(path, "x");
        assertEquals(await readFile(path), "x");
    }
});

isolatedTest("Unknown providers are rejected", async () => {
    for (const provider of ["nope", "toString"]) {
        const config = { provider, bucketName: "bucket" } as unknown as BucketConfig;
        await assertRejects(() => initBucket(config), Error, "Unknown storage provider");
    }
});

isolatedTest("Buckets with the same bucketName are independent", async () => {
    await initBucket(memory, "one");
    await initBucket(memory, "two");
    await writeFile("file", "1", "one");
    await writeFile("file", "2", "two");
    assertEquals(await readFile("file", "one"), "1");
    assertEquals(await readFile("file", "two"), "2");
});

isolatedTest("Initializing a bucket again starts over", async () => {
    await initBucket({ ...memory, cache: { enabled: true } });
    await writeFile("file", "old");
    await initBucket(memory);
    assertEquals(await readFile("file"), null);
    assertEquals(getCacheStats("bucket"), null);
});

isolatedTest("Moving a file to its own path keeps it", async () => {
    await initBucket(memory);
    await writeFile("file", "content");
    await moveFile("file", "file");
    assertEquals(await readFile("file"), "content");
    await assertRejects(() => moveFile("missing", "missing"), Error, "File not found");
    await assertRejects(() => moveFile("missing", "other"), Error, "File not found");
});

isolatedTest("The memory provider doesn't share arrays with the caller", async () => {
    await initBucket(memory);
    const data = new Uint8Array([1, 2, 3]);
    await writeFile("file", data);
    data[0] = 9;
    (await readBuffer("file"))![1] = 9;
    assertEquals(await readBuffer("file"), new Uint8Array([1, 2, 3]));
});

isolatedTest("Cached binary content survives being read as text", async () => {
    await initBucket({ ...memory, cache: { enabled: true, includeWrites: false } });
    const data = new Uint8Array([0xff, 0xfe, 0x00, 0x80]);
    await writeFile("file", data);
    await readFile("file");
    assertEquals(getCacheStats("bucket")!.size, 1);
    const cached = await readBuffer("file");
    assertEquals(cached, data);
    cached![0] = 0;
    assertEquals(await readBuffer("file"), data);
});

isolatedTest("The cache is updated or invalidated by changes", async () => {
    for (const includeWrites of [true, false]) {
        resetBucket();
        await initBucket({ ...memory, cache: { enabled: true, includeWrites } });
        await writeFile("file", "old");
        await readFile("file");
        await writeFile("file", "new");
        assertEquals(await readFile("file"), "new");

        await writeFile("target", "target");
        await readFile("target");
        await moveFile("file", "target");
        assertEquals(await readFile("target"), "new");
        assertEquals(await readFile("file"), null);

        await deleteFile("target");
        assertEquals(await readFile("target"), null);
    }
});

isolatedTest("A failed write leaves nothing in the cache", async () => {
    await initBucket({ ...memory, cache: { enabled: true } });
    await writeFile("file", "old");
    const { plugin } = getBucket();
    const write = plugin.write.bind(plugin);
    plugin.write = async (...args) => {
        await write(...args);
        throw new Error("Connection lost after the write");
    };
    await assertRejects(() => writeFile("file", "new"), Error, "Connection lost");
    assertEquals(await readFile("file"), "new");
});

isolatedTest("The default bucket doesn't use the cache of another bucket", async () => {
    await initBucket(memory, "first");
    await initBucket({ ...memory, cache: { enabled: true } }, "second");
    await writeFile("file", "2", "second");
    assertEquals(await readFile("file"), null);
});

isolatedTest("Cache: a slow read doesn't replace newer content", async () => {
    const cache = new Cache();
    let finishRead = (_content: Uint8Array) => {};
    const read = cache.read("key", () => new Promise((resolve) => finishRead = resolve));
    await cache.change("key", () => Promise.resolve(), new Uint8Array([2]));
    finishRead(new Uint8Array([1]));
    assertEquals(await read, new Uint8Array([1]));
    assertEquals(cache.get("key"), new Uint8Array([2]));
});

isolatedTest("Cache: nothing is cached when overlapping writes finish in an unknown order", async () => {
    const cache = new Cache();
    let finishFirst = () => {};
    const first = cache.change("key", () => new Promise((resolve) => finishFirst = resolve), new Uint8Array([1]));
    await cache.change("key", () => Promise.resolve(), new Uint8Array([2]));
    finishFirst();
    await first;
    assertEquals(cache.get("key"), null);
});

isolatedTest("Cache: evicts the least recently used entry", () => {
    const cache = new Cache(2);
    cache.set("a", new Uint8Array(1));
    cache.set("b", new Uint8Array(1));
    cache.get("a");
    cache.set("c", new Uint8Array(1));
    assertNotEquals(cache.get("a"), null);
    assertEquals(cache.get("b"), null);
    assertEquals(cache.size, 2);
});

isolatedTest("Cache: keeps track of the used memory", () => {
    const cache = new Cache(undefined, 100);
    cache.set("a", new Uint8Array(40));
    cache.set("b", new Uint8Array(40));
    cache.set("a", new Uint8Array(80));
    assertEquals([cache.size, cache.memorySize], [1, 80]);
    cache.set("huge", new Uint8Array(101));
    assertEquals([cache.size, cache.memorySize], [1, 80]);
    cache.set("a", new Uint8Array(101));
    assertEquals([cache.size, cache.memorySize], [0, 0]);
});

isolatedTest("Listing by prefix matches incomplete names", async () => {
    await initBucket(memory);
    await writeFile("hello.txt", "");
    await writeFile("dir/hello.txt", "");
    assertEquals(await listFiles("hel"), ["hello.txt"]);
});
