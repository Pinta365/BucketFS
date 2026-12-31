/**
 * Regression tests for the local filesystem (fs) provider.
 */
import { test } from "@cross/test";
import { assertEquals, assertRejects } from "@std/assert";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import {
    checkBucketAuth,
    deleteFile,
    fileExists,
    getBucket,
    initBucket,
    listFiles,
    moveFile,
    readBuffer,
    readFile,
    resetBucket,
    StorageError,
    writeFile,
} from "../mod.ts";
import { mktempdir } from "../src/plugins/fs/fsCompat.ts";

async function withDirectory(run: (directory: string) => Promise<void>): Promise<void> {
    const directory = await mktempdir("bucketfs-test-");
    resetBucket();
    try {
        await run(directory);
    } finally {
        resetBucket();
        await rm(directory, { recursive: true });
    }
}

test("fs: paths can't leave the root directory", () =>
    withDirectory(async (directory) => {
        await initBucket({ provider: "fs", bucketName: "bucket", rootDirectory: join(directory, "root") });
        await assertRejects(() => writeFile("../escaped.txt", "x"), StorageError, "Invalid path");
        await assertRejects(() => listFiles("../"), StorageError, "Invalid path");

        // Only a separator on Windows, elsewhere it is a part of the name
        await writeFile("..\\escaped.txt", "x").catch(() => {});
        // The plugin has its own check
        const { plugin } = getBucket();
        await assertRejects(() => plugin.write("", "../escaped.txt", "x"), StorageError, "outside the root");

        assertEquals((await readdir(directory)).filter((name) => name !== "root"), []);
    }));

test("fs: the root directory is created when needed", () =>
    withDirectory(async (directory) => {
        const rootDirectory = join(directory, "new", "root");
        await initBucket({ provider: "fs", bucketName: "bucket", rootDirectory });
        assertEquals(await checkBucketAuth(), false);
        assertEquals(await listFiles(), []);
        await writeFile("file.txt", "content");
        assertEquals(await readFile("file.txt"), "content");
        assertEquals(await checkBucketAuth(), true);
    }));

test("fs: listing works with a trailing slash and incomplete names", () =>
    withDirectory(async (directory) => {
        await initBucket({ provider: "fs", bucketName: "bucket", rootDirectory: `${directory}/` });
        for (const path of ["hello.txt", "dir/hello.txt", "dir/sub/a.txt", "dirt/b.txt"]) {
            await writeFile(path, "");
        }
        const list = async (prefix?: string) => (await listFiles(prefix)).sort();
        assertEquals(await list(), ["dir/hello.txt", "dir/sub/a.txt", "dirt/b.txt", "hello.txt"]);
        assertEquals(await list("hel"), ["hello.txt"]);
        assertEquals(await list("dir"), ["dir/hello.txt", "dir/sub/a.txt", "dirt/b.txt"]);
        assertEquals(await list("/dir/"), ["dir/hello.txt", "dir/sub/a.txt"]);
        assertEquals(await list("dir/s"), ["dir/sub/a.txt"]);
        assertEquals(await list("missing/"), []);
    }));

test("fs: buckets with the same name use their own directory", () =>
    withDirectory(async (directory) => {
        const config = { provider: "fs", bucketName: "bucket" } as const;
        await initBucket({ ...config, rootDirectory: join(directory, "one") }, "one");
        await initBucket({ ...config, rootDirectory: join(directory, "two") }, "two");
        await writeFile("file", "1", "one");
        await writeFile("file", "2", "two");
        assertEquals(await readFile("file", "one"), "1");
        assertEquals((await readdir(directory)).sort(), ["one", "two"]);
    }));

test("fs: moving keeps the content", () =>
    withDirectory(async (directory) => {
        await initBucket({ provider: "fs", bucketName: "bucket", rootDirectory: directory });
        await writeFile("a.txt", "a");
        await writeFile("b.txt", "b");
        await moveFile("a.txt", "a.txt");
        assertEquals(await readFile("a.txt"), "a");
        // The same file on filesystems that ignore case
        await moveFile("a.txt", "A.txt");
        assertEquals(await readFile("A.txt"), "a");
        await moveFile("A.txt", "/A.txt");
        assertEquals(await readFile("A.txt"), "a");
        await moveFile("A.txt", "new/dir/b.txt");
        await moveFile("new/dir/b.txt", "b.txt");
        assertEquals(await readFile("b.txt"), "a");
        await assertRejects(() => moveFile("missing", "c.txt"), Error, "File not found");
    }));

test("fs: directories are not files", () =>
    withDirectory(async (directory) => {
        await initBucket({ provider: "fs", bucketName: "bucket", rootDirectory: directory });
        await mkdir(join(directory, "dir"));
        await writeFile("file", "");
        for (const path of ["dir", "file/child", "missing"]) {
            assertEquals(await fileExists(path), false);
            assertEquals(await readFile(path), null);
            await deleteFile(path);
        }
        assertEquals((await readdir(directory)).sort(), ["dir", "file"]);
    }));

test("fs: readBuffer returns a plain Uint8Array", () =>
    withDirectory(async (directory) => {
        await initBucket({ provider: "fs", bucketName: "bucket", rootDirectory: directory });
        await writeFile("file", new Uint8Array([1, 2, 3]));
        assertEquals((await readBuffer("file"))!.constructor, Uint8Array);
    }));
