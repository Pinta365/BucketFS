# BucketFS

A simple file system abstraction that supports multiple cloud storage providers like Amazon S3, Cloudflare R2, Google
Cloud Storage, and DigitalOcean Spaces. BucketFS provides a interface for working with different cloud storage services,
making it easy to switch between providers or acting as a bridge between providers without changing your application
code.

Can also be used to persist storage in serverless environments (e.g., Deno Deploy or Cloudflare Workers)

## Features

- Support for multiple storage providers (Amazon S3, Cloudflare R2, Google Cloud Storage, DigitalOcean Spaces, Dropbox,
  Memory, Local Filesystem)
- Plugin-based architecture with lazy loading - dependencies are only loaded when needed
- Optional in-memory caching for improved performance
- Simple and consistent API for file operations
- TypeScript support with full type definitions
- Easy provider switching without code changes

**Important Note on Costs:** Using BucketFS involves interacting with third-party cloud storage providers (Amazon S3,
Cloudflare R2, Google Cloud Storage, DigitalOcean Spaces). These providers typically charge for storage, data transfer,
and operations. While most providers offer a free tier, it is the user's responsibility to understand and monitor the
pricing of their chosen provider to avoid unexpected costs. The memory and filesystem providers have no costs and don't
require any cloud account setup.

## Installation

See JSR package page for information on how to add the library to your code base.

## Quick Start

```typescript
import { initBucket, readFile, writeFile } from "@pinta365/bucketfs";

// Initialize with Amazon S3
await initBucket({
    provider: "aws-s3",
    bucketName: "my-bucket",
    region: "us-east-1",
    credentials: {
        accessKeyId: "your-access-key",
        secretAccessKey: "your-secret-key",
    },
});

// Write a file
await writeFile("test.txt", "Hello, World!");

// Read a file
const content = await readFile("test.txt");
console.log(content); // "Hello, World!"
```

## Supported Providers

### Amazon S3

```typescript
await initBucket({
    provider: "aws-s3",
    bucketName: "my-bucket",
    region: "us-east-1",
    credentials: {
        accessKeyId: "your-access-key",
        secretAccessKey: "your-secret-key",
    },
});
```

### Cloudflare R2

```typescript
await initBucket({
    provider: "cf-r2",
    bucketName: "my-bucket",
    accountId: "YOUR_ACCOUNT_ID",
    credentials: {
        accessKeyId: "your-access-key",
        secretAccessKey: "your-secret-key",
    },
});
```

### Google Cloud Storage

```typescript
await initBucket({
    provider: "gcs",
    bucketName: "my-bucket",
    projectId: "your-project-id",
    credentials: {
        clientEmail: "your-service-account",
        privateKey: "your-private-key",
    },
});
```

### DigitalOcean Spaces

```typescript
await initBucket({
    provider: "do-spaces",
    bucketName: "my-bucket",
    region: "nyc3",
    credentials: {
        accessKeyId: "your-access-key",
        secretAccessKey: "your-secret-key",
    },
});
```

### Dropbox

Dropbox cloud storage integration. The `bucketName` acts as a folder path in your Dropbox account.

The plugin requires the following permissions:

- `files.content.write` - For writing files
- `files.content.read` - For reading files
- `files.metadata.read` - For listing files
- `files.metadata.write` - For deleting/moving files

* In "OAuth 2" section of the Dropbox developer console, click "Generate access token" (for development/testing)
* For production, implement OAuth2 flow with these scopes (see
  [Dropbox OAuth Guide](https://www.dropbox.com/developers/reference/oauth-guide))

```typescript
await initBucket({
    provider: "dropbox",
    bucketName: "my-folder", // Acts as a folder path in Dropbox
    credentials: {
        accessToken: "your-dropbox-access-token",
    },
});
```

### Memory Provider

The memory provider stores all data in memory only (no persistence). Perfect for testing, development, or temporary
storage. No credentials needed!

```typescript
await initBucket({
    provider: "memory",
    bucketName: "my-bucket",
    // No credentials needed
});
```

### Filesystem Provider

The filesystem provider stores files on the local filesystem. Perfect for local development, testing, or when you need
persistent storage without cloud services. Works in Deno, Node.js and Bun. No credentials needed! The root directory is
created on the first write, and paths can't leave it.

```typescript
await initBucket({
    provider: "fs",
    bucketName: "my-bucket",
    rootDirectory: "/path/to/storage", // Required: root directory for file storage
    // No credentials needed
});
```

## API Reference

### Configuration

```typescript
interface BucketConfig {
    provider: "aws-s3" | "cf-r2" | "gcs" | "do-spaces" | "dropbox" | "memory" | "fs";
    bucketName: string;
    region?: string; // Required for AWS S3 and DigitalOcean Spaces
    accountId?: string; // Required for Cloudflare R2
    projectId?: string; // Required for Google Cloud Storage
    rootDirectory?: string; // Required for filesystem provider
    credentials?: {
        // For AWS S3, Cloudflare R2, and DigitalOcean Spaces:
        accessKeyId?: string;
        secretAccessKey?: string;
        // For Google Cloud Storage:
        clientEmail?: string;
        privateKey?: string;
        // For Dropbox:
        accessToken?: string;
    }; // Not required for memory or fs provider
    cache?: {
        enabled: boolean;
        maxSize?: number; // Maximum number of cached entries
        maxMemorySize?: number; // Maximum memory size in bytes
        ttl?: number; // Time-to-live in milliseconds
        includeWrites?: boolean; // Cache write operations (default: true)
        includeReads?: boolean; // Cache read operations (default: true)
    };
}
```

### Caching

BucketFS supports optional in-memory caching to reduce API calls and improve performance. Caching can be configured per
bucket:

```typescript
await initBucket({
    provider: "aws-s3",
    bucketName: "my-bucket",
    region: "us-east-1",
    credentials: {
        accessKeyId: "your-access-key",
        secretAccessKey: "your-secret-key",
    },
    cache: {
        enabled: true,
        maxSize: 1000, // Cache up to 1000 files
        maxMemorySize: 50 * 1024 * 1024, // Or limit by memory (50MB)
        ttl: 3600000, // Cache entries expire after 1 hour
    },
});
```

You can use either `maxSize` (file count limit) or `maxMemorySize` (memory limit in bytes), or both. If both are set,
either limit can trigger cache eviction.

### Core Functions

#### `initBucket(config: BucketConfig, name?: string): Promise<string>`

Initialize a bucket with the specified configuration. Optionally provides a custom `name` for the bucket instance,
allowing you to manage multiple buckets simultaneously. Returns the name of the initialized bucket instance.

BucketFS uses a plugin-based architecture where each storage provider is implemented as an isolated plugin. Plugins are
lazy-loaded only when their provider is used.

Every call creates an independent instance, and replaces an existing instance with the same name. Give buckets that have
the same `bucketName`, for example in different regions, different names:

```typescript
await initBucket({ ...config, region: "eu-west-1" }, "europe");
await initBucket({ ...config, region: "us-east-1" }, "america");
await writeFile("test.txt", "Hello", "europe");
```

#### `getBucket(name?: string): BucketInstance`

Get a specific bucket instance by its `name`. If no name is provided, it returns the first initialized bucket instance.
Throws an error if the bucket instance doesn't exist.

#### `resetBucket(name?: string): void`

Reset a specific bucket instance identified by its `name`. If no name is provided, all active bucket instances are
reset.

#### `listBuckets(): string[]`

List the names of all currently active bucket instances. Returns an array of strings.

### File Operations

Paths use `/` as the separator. Empty paths and paths with `.` or `..` segments are rejected.

#### `writeFile(path: string, content: string | Uint8Array, bucketName?: string): Promise<void>`

Write content to a file at the specified `path` in the bucket. The `content` can be a string or a `Uint8Array`. An
optional `bucketName` can be provided to write to a specific initialized bucket instance.

#### `readFile(path: string, bucketName?: string): Promise<string | null>`

Read content from a file at the specified `path` in the bucket. Returns the file content as a string. Returns `null` if
the file does not exist at the given path. Throws an error for other read operation failures. An optional `bucketName`
can be provided to read from a specific initialized bucket instance.

#### `readBuffer(path: string, bucketName?: string): Promise<Uint8Array | null>`

Read content from a file at the specified `path` in the bucket as binary data. Returns the file content as a
`Uint8Array`. Returns `null` if the file does not exist at the given path. Throws an error for other read operation
failures. This is useful for reading binary files (images, videos, etc.) without UTF-8 decoding. An optional
`bucketName` can be provided to read from a specific initialized bucket instance.

#### `deleteFile(path: string, bucketName?: string): Promise<void>`

Delete a file at the specified `path` from the bucket. Does nothing if the file doesn't exist. An optional `bucketName`
can be provided to delete from a specific initialized bucket instance.

#### `moveFile(oldPath: string, newPath: string, bucketName?: string): Promise<void>`

Move or rename a file in the bucket. This operation moves a file from an `oldPath` to a `newPath`. If the new path
specifies a different directory, the file is moved. If the new path specifies the same directory but a different name,
the file is renamed. If both the directory and name change, the file is moved and renamed. This is typically implemented
as a copy to the new path followed by a deletion of the old path. An existing file at the new path is replaced, except
on Dropbox where the move fails. An optional `bucketName` can be provided to perform the operation on a specific
initialized bucket instance.

#### `listFiles(prefix?: string, bucketName?: string): Promise<string[]>`

List all files in the bucket, including those in subdirectories. Returns an array of file paths. An optional `prefix`
limits the list to paths that start with it. End it with a slash to list a directory (e.g., `"my-folder/"`). An optional
`bucketName` can be provided to list files from a specific initialized bucket instance.

#### `fileExists(path: string, bucketName?: string): Promise<boolean>`

Check if a file exists at the specified `path` in the bucket. Returns `true` if the file exists, `false` otherwise.
Throws an error if the check operation fails (other than the file not being found). S3-compatible providers also answer
`false` when the bucket itself is missing. An optional `bucketName` can be provided to check within a specific
initialized bucket instance.

#### `checkBucketAuth(bucketName?: string): Promise<boolean>`

Check the credentials with a request that costs little or nothing. Returns `false` if they are rejected, and throws an
error if the check fails for another reason, for example a network failure. The filesystem provider checks that the root
directory exists.

### Errors

Failures reported by a storage provider are thrown as a `StorageError`, with a `kind` and the HTTP `status` if there is
one. The kinds are `not-found`, `unauthorized`, `invalid-path` and `other`. Network failures are thrown as they are.
`moveFile` wraps the error, which is then available as its `cause`.

```typescript
import { StorageError, writeFile } from "@pinta365/bucketfs";

try {
    await writeFile("test.txt", "Hello");
} catch (error) {
    if (error instanceof StorageError && error.kind === "unauthorized") {
        console.error("Check the credentials");
    }
}
```

### Cache Management

#### `clearCache(bucketName?: string): void`

Clear cache for a specific bucket or all buckets. If `bucketName` is provided, clears cache for that bucket only.
Otherwise, clears cache for all buckets.

#### `getCacheStats(bucketName?: string): { size: number; maxSize: number | undefined; memorySize: number; maxMemorySize: number | undefined; } | null`

Get cache statistics for a bucket. Returns `null` if caching is not enabled or bucket doesn't exist.

## Examples

See the `/examples`-folder for complete examples, including:

- Basic usage (`basic_example.ts`)
- Caching features (`cache_example.ts`)
- Memory provider (`memory_example.ts`)
- Multi-bucket operations (`backup_job.ts`)

## Plugin System

BucketFS uses a plugin-based architecture where each storage provider is implemented as an isolated plugin. This design
ensures:

- **Lazy Loading**: Dependencies are only loaded when a specific provider is used
- **Isolated Dependencies**: Each plugin manages its own dependencies
- **Easy Extension**: Adding new providers is straightforward

Want to add support for a new storage provider? See [PLUGINS.md](./PLUGINS.md) for a complete guide on creating custom
plugins.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request or open Issues.

## License

MIT
