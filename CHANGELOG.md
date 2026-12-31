# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Before 1.0.0, a new minor version can contain breaking
changes.

## [Unreleased]

## [0.3.0] - 2026-12-31

### Breaking changes

- Every `initBucket` call creates an independent bucket instance. Buckets with the same provider and `bucketName` used
  to share one connection, even when their region, root directory or credentials differed. Initializing a memory bucket
  again now gives an empty bucket
- Paths that are empty or contain `.` or `..` segments are rejected with a `StorageError`
- `checkBucketAuth` only returns `false` when the credentials are rejected. Other failures, such as a network error or a
  missing bucket, are thrown
- `fileExists` on Dropbox throws when the check fails, instead of returning `false`
- `listFiles` treats the prefix as the start of the path on all providers. On the filesystem and Dropbox it used to be a
  directory name, so `"dir"` now also lists `"dirt/file.txt"`. Use `"dir/"` for a directory
- Reading from a missing Google Cloud Storage bucket throws instead of returning `null`
- `getCacheStats` reports the actual number of bytes for text, and content larger than `maxMemorySize` is not cached

### Added

- `StorageError` with a `kind` (`not-found`, `unauthorized`, `invalid-path` or `other`) and the HTTP `status`
- The `ProviderPlugin` type is exported
- Tests that simulate the cloud services, and CI for Deno, Node.js and Bun

### Fixed

#### All providers

- The package works in Node.js. In 0.2.0 no provider could be loaded there
- Moving a file to its own path deleted it
- The cache returned old content after a write with `includeWrites: false`, corrupted binary content that had been read
  with `readFile`, evicted entries in the wrong order and miscounted the used memory
- Slow or failed operations could leave outdated content in the cache

#### S3, R2 and Spaces

- `fileExists` threw an error for missing files
- File names with spaces, non-ASCII characters or any of `!'()*#?%` failed or were stored under another name
- Lists stopped after the first page, and returned names with `&`, `<` or `>` as XML entities
- Moving a file deleted the original when the copy failed after S3 had answered with status 200
- Binary content was corrupted when the response had no content type
- AWS S3 buckets with dots in the name failed the certificate check

#### Google Cloud Storage

- Access tokens were shared between service accounts, so a second account used the token of the first
- Lists stopped after the first page
- Deleting a missing file threw an error, unlike the other providers

#### Dropbox

- File names with characters outside of Latin-1 failed
- Deleting a missing file threw an error
- `deleteFile` on a folder deleted the folder with everything in it
- All errors about a path were reported as a missing file

#### Filesystem

- **Security:** paths with `..` could read, write and delete files outside of the root directory
- Writing failed when the root directory didn't exist
- `listFiles` cut off the start of the names when the root directory ended with a slash
- Renaming a file to a different case deleted it on filesystems that ignore case
