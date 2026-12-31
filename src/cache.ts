/**
 * Cache entry structure for storing file contents.
 */
interface CacheEntry {
    /** The cached content */
    content: Uint8Array;
    /** Timestamp when the entry was created/updated */
    timestamp: number;
}

/**
 * Marks an ongoing read or write of a key. It stops being valid when the key changes meanwhile,
 * so that the result of a slow operation never replaces newer content.
 */
interface PendingOperation {
    key: string;
    valid: boolean;
}

/**
 * In-memory cache for bucket file operations.
 * Evicts the least recently used entry when the cache size or memory limit is reached.
 */
export class Cache {
    /** Ordered from least to most recently used */
    private entries: Map<string, CacheEntry> = new Map();
    private pending: Set<PendingOperation> = new Set();
    private maxSize?: number;
    private maxMemorySize?: number;
    private currentMemorySize = 0;
    private ttl?: number;

    /**
     * Create a new cache instance.
     *
     * @param maxSize Maximum number of cached entries (undefined = no limit)
     * @param maxMemorySize Maximum memory size in bytes (undefined = no limit)
     * @param ttl Time-to-live in milliseconds (undefined = no expiration)
     */
    constructor(maxSize?: number, maxMemorySize?: number, ttl?: number) {
        this.maxSize = maxSize;
        this.maxMemorySize = maxMemorySize;
        this.ttl = ttl;
    }

    /**
     * Get a copy of the cached content for a key.
     *
     * @param key Cache key
     * @returns Cached content or null if not found/expired
     */
    get(key: string): Uint8Array | null {
        const entry = this.entries.get(key);
        if (!entry) {
            return null;
        }

        if (this.ttl && (Date.now() - entry.timestamp) > this.ttl) {
            this.remove(key);
            return null;
        }

        // Move the entry to the most recently used position
        this.entries.delete(key);
        this.entries.set(key, entry);

        return new Uint8Array(entry.content);
    }

    /**
     * Store a copy of the content in the cache.
     * Content that is larger than the memory limit is not cached.
     *
     * @param key Cache key
     * @param content Content to cache
     */
    set(key: string, content: Uint8Array): void {
        this.remove(key);

        const maxSize = this.maxSize ?? Infinity;
        const maxMemorySize = this.maxMemorySize ?? Infinity;
        if (maxSize < 1 || content.length > maxMemorySize) {
            return;
        }

        while (this.entries.size + 1 > maxSize || this.currentMemorySize + content.length > maxMemorySize) {
            const leastRecentlyUsed = this.entries.keys().next();
            if (leastRecentlyUsed.done) break;
            this.remove(leastRecentlyUsed.value);
        }

        this.currentMemorySize += content.length;
        this.entries.set(key, { content: new Uint8Array(content), timestamp: Date.now() });
    }

    /**
     * Delete a cache entry, and keep ongoing operations on the key from caching their result.
     *
     * @param key Cache key to delete
     */
    delete(key: string): void {
        this.remove(key);
        for (const operation of this.pending) {
            if (operation.key === key) operation.valid = false;
        }
    }

    /**
     * Clear all cache entries.
     */
    clear(): void {
        this.entries.clear();
        this.currentMemorySize = 0;
        for (const operation of this.pending) {
            operation.valid = false;
        }
    }

    /**
     * Run a storage read, and cache its result unless the key changed while it was running.
     */
    async read(key: string, operation: () => Promise<Uint8Array | null>): Promise<Uint8Array | null> {
        const pending = this.start(key);
        try {
            const content = await operation();
            if (content !== null && pending.valid) {
                this.set(key, content);
            }
            return content;
        } finally {
            this.pending.delete(pending);
        }
    }

    /**
     * Run a storage operation that changes the key, and drop what was cached for it.
     *
     * @param key Cache key
     * @param operation The storage operation
     * @param content The new content to cache, if any
     */
    async change(key: string, operation: () => Promise<void>, content?: Uint8Array): Promise<void> {
        this.delete(key);
        const pending = this.start(key);
        try {
            await operation();
        } catch (error) {
            // The storage may or may not have applied the change
            pending.valid = false;
            throw error;
        } finally {
            this.pending.delete(pending);
            this.delete(key);
        }
        if (content && pending.valid) {
            this.set(key, content);
        }
    }

    /**
     * Get current cache size.
     *
     * @returns Number of cached entries
     */
    get size(): number {
        return this.entries.size;
    }

    /**
     * Get maximum cache size.
     *
     * @returns Maximum number of entries (undefined if no limit)
     */
    get maxCacheSize(): number | undefined {
        return this.maxSize;
    }

    /**
     * Get current memory usage in bytes.
     *
     * @returns Current memory usage
     */
    get memorySize(): number {
        return this.currentMemorySize;
    }

    /**
     * Get maximum memory size.
     *
     * @returns Maximum memory size in bytes (undefined if no limit)
     */
    get maxMemoryLimit(): number | undefined {
        return this.maxMemorySize;
    }

    private start(key: string): PendingOperation {
        const operation = { key, valid: true };
        this.pending.add(operation);
        return operation;
    }

    private remove(key: string): void {
        const entry = this.entries.get(key);
        if (entry) {
            this.currentMemorySize -= entry.content.length;
            this.entries.delete(key);
        }
    }
}

/**
 * Cache configuration options.
 */
export interface CacheOptions {
    /** Enable/disable caching (default: false) */
    enabled: boolean;
    /** Maximum number of cached entries per bucket (undefined = no limit) */
    maxSize?: number;
    /** Maximum memory size in bytes (undefined = no limit). If both maxSize and maxMemorySize are set, either limit can trigger eviction */
    maxMemorySize?: number;
    /** Time-to-live in milliseconds (undefined = no expiration) */
    ttl?: number;
    /** Cache write operations (default: true) */
    includeWrites?: boolean;
    /** Cache read operations (default: true) */
    includeReads?: boolean;
}

// Global cache storage per bucket instance
const bucketCaches = new Map<string, Cache>();

/**
 * Get cache instance for a specific bucket.
 *
 * @param bucketName Bucket instance name
 * @returns Cache instance or null if not found
 */
export function getCache(bucketName?: string): Cache | null {
    const instanceName = bucketName || Array.from(bucketCaches.keys())[0];
    return bucketCaches.get(instanceName) || null;
}

/**
 * Set cache instance for a specific bucket.
 *
 * @param bucketName Bucket instance name
 * @param cache Cache instance to set
 */
export function setCache(bucketName: string, cache: Cache): void {
    bucketCaches.set(bucketName, cache);
}

/**
 * Remove cache instance for a specific bucket.
 *
 * @param bucketName Bucket instance name
 */
export function removeCache(bucketName: string): void {
    bucketCaches.delete(bucketName);
}

/**
 * Clear cache for a specific bucket or all buckets.
 *
 * @param bucketName Optional bucket instance name (if not provided, clears all)
 */
export function clearCache(bucketName?: string): void {
    if (bucketName) {
        const cache = bucketCaches.get(bucketName);
        if (cache) {
            cache.clear();
        }
    } else {
        bucketCaches.forEach((cache) => cache.clear());
    }
}

/**
 * Get cache statistics for a bucket.
 *
 * @param bucketName Optional bucket instance name
 * @returns Cache statistics or null if cache not found
 */
export function getCacheStats(bucketName?: string): {
    size: number;
    maxSize: number | undefined;
    memorySize: number;
    maxMemorySize: number | undefined;
} | null {
    const cache = getCache(bucketName);
    if (!cache) return null;
    return {
        size: cache.size,
        maxSize: cache.maxCacheSize,
        memorySize: cache.memorySize,
        maxMemorySize: cache.maxMemoryLimit,
    };
}
