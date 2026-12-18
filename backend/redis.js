import { createClient } from "redis";
import { Redis as UpstashRedis } from "@upstash/redis";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { getTenantContext } from "./tenantContext.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

// Cache backend: Upstash (over HTTPS) when UPSTASH_REDIS_REST_URL and
// UPSTASH_REDIS_REST_TOKEN are set; otherwise a local Redis server. Either
// way, an in-memory cache keeps the app working if Redis is unreachable.
const upstashUrl = (process.env.UPSTASH_REDIS_REST_URL || "").trim();
const upstashToken = (process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
const useUpstash = Boolean(upstashUrl && upstashToken);
if (upstashUrl && !upstashToken) {
    console.warn("UPSTASH_REDIS_REST_URL is set but UPSTASH_REDIS_REST_TOKEN is empty: using local Redis instead.");
}

// Both clients are wrapped in the same small interface the helpers below use:
// get, set(key, value, { EX, NX }), del(key | keys[]), keys(pattern).
const createUpstashStore = () => {
    const client = new UpstashRedis({ url: upstashUrl, token: upstashToken, automaticDeserialization: false });
    const store = {
        kind: "Upstash Redis",
        isReady: false,
        get: (key) => client.get(key),
        set: (key, value, options = {}) => client.set(key, value, {
            ...(options.EX ? { ex: options.EX } : {}),
            ...(options.NX ? { nx: true } : {}),
        }),
        del: (keys) => {
            const list = [].concat(keys).filter(Boolean);
            return list.length ? client.del(...list) : 0;
        },
        // SCAN in batches instead of KEYS, so large databases are not blocked.
        keys: async (pattern) => {
            const found = [];
            let cursor = "0";
            do {
                const [next, batch] = await client.scan(cursor, { match: pattern, count: 500 });
                found.push(...batch);
                cursor = String(next);
            } while (cursor !== "0");
            return found;
        },
    };
    client.ping()
        .then(() => { store.isReady = true; console.log("Upstash Redis connected."); })
        .catch((err) => console.warn("Upstash Redis is unavailable; using in-memory fallbacks:", err.message));
    return store;
};

const createLocalStore = () => {
    const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";
    const redisHost = new URL(redisUrl).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!["localhost", "127.0.0.1", "::1"].includes(redisHost)) {
        throw new Error("REDIS_URL must point to localhost. For a hosted Redis, set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.");
    }
    const client = createClient({
        url: redisUrl,
        socket: { reconnectStrategy: (retries) => Math.min(retries * 500, 5000) },
    });
    let lastError = "";
    client.on("error", (err) => {
        // Log each distinct error once instead of on every reconnect attempt.
        if (err.message !== lastError) console.warn("Local Redis connection error:", err.message);
        lastError = err.message;
    });
    client.connect()
        .then(() => { lastError = ""; console.log("Local Redis connected."); })
        .catch((err) => console.warn("Local Redis is unavailable; using in-memory fallbacks:", err.message));
    return {
        kind: "Local Redis",
        get isReady() { return client.isReady; },
        get: (key) => client.get(key),
        set: (key, value, options) => client.set(key, value, options),
        del: (keys) => client.del(keys),
        keys: (pattern) => client.keys(pattern),
        client,
    };
};

const redis = useUpstash ? createUpstashStore() : createLocalStore();

const redisReady = () => redis.isReady;
// Cached results are kept apart per company and per view: a garage admin's
// results (one garage) never mix with the owner's or a customer's (whole
// company), even when they share the same default location.
const tenantView = (tenant) => tenant.locationScope === "location" && tenant.locationId ? `location:${tenant.locationId}` : "company";
const tenantScopedKey = (key) => {
    const tenant = getTenantContext();
    if (String(key).startsWith("garage:user_")) return key;
    return tenant?.companyId ? `tenant:${tenant.companyId}:${tenantView(tenant)}:${key}` : key;
};
// Changes in one garage can show up in every view of the company (the owner's
// totals, customers' history), so invalidation clears all of them.
const companyWidePattern = (key) => {
    const tenant = getTenantContext();
    if (String(key).startsWith("garage:user_")) return key;
    return tenant?.companyId ? `tenant:${tenant.companyId}:*:${key}` : key;
};

// Cache Telemetry & In-Memory Resilient Cache Fallback
const memoryCache = new Map();
const MAX_MEMORY_CACHE_ITEMS = 500;
const cacheStats = {
    hits: 0,
    misses: 0,
    sets: 0,
    invalidations: 0,
};

const cleanupMemoryCache = () => {
    const now = Date.now();
    for (const [k, v] of memoryCache.entries()) {
        if (v.expiresAt <= now) {
            memoryCache.delete(k);
        }
    }
    if (memoryCache.size > MAX_MEMORY_CACHE_ITEMS) {
        const oldestKeys = Array.from(memoryCache.keys()).slice(0, 100);
        for (const k of oldestKeys) memoryCache.delete(k);
    }
};

// Helper Functions for Clean, Safe Caching with In-Memory Resiliency
export const getCache = async (key) => {
    const scopedKey = tenantScopedKey(key);
    try {
        if (redisReady()) {
            const data = await redis.get(scopedKey);
            if (data !== null && data !== undefined) {
                cacheStats.hits++;
                if (typeof data === "string") {
                    try {
                        return JSON.parse(data);
                    } catch {
                        return data;
                    }
                }
                return data;
            }
        }
    } catch (err) {
        console.warn(`Redis getCache error for key [${key}], checking in-memory fallback:`, err.message);
    }

    // Check resilient local memory cache fallback
    const local = memoryCache.get(scopedKey);
    if (local && local.expiresAt > Date.now()) {
        cacheStats.hits++;
        return local.value;
    }

    cacheStats.misses++;
    return null;
};

export const setCache = async (key, value, ttlSeconds = 600) => {
    const scopedKey = tenantScopedKey(key);
    cacheStats.sets++;
    const expiresAt = Date.now() + ttlSeconds * 1000;

    try {
        if (redisReady()) {
            await redis.set(scopedKey, JSON.stringify(value), { EX: ttlSeconds });
        }
    } catch (err) {
        console.warn(`Redis setCache error for key [${key}]:`, err.message);
    }

    // Also populate local memory cache for resilience & instant fallback
    cleanupMemoryCache();
    memoryCache.set(scopedKey, { value, expiresAt });
};

export const deleteCache = async (key) => {
    const tenant = getTenantContext();
    if (tenant?.companyId && !String(key).startsWith("garage:user_")) {
        // Same key in every view of the company. Escape glob characters in the key itself.
        return deleteCachePattern(String(key).replace(/[*?[\]]/g, "\\$&"));
    }
    cacheStats.invalidations++;
    memoryCache.delete(key);
    try {
        if (redisReady()) {
            await redis.del(key);
        }
    } catch (err) {
        console.warn(`Redis deleteCache error for key [${key}]:`, err.message);
    }
};

export const deleteCachePattern = async (pattern) => {
    const scopedPattern = companyWidePattern(pattern);
    cacheStats.invalidations++;

    // Invalidate matching keys in local memory cache
    try {
        const regexPattern = new RegExp("^" + scopedPattern.split("*").map((part) => part.replace(/\\(.)/g, "$1").replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
        for (const k of memoryCache.keys()) {
            if (regexPattern.test(k)) {
                memoryCache.delete(k);
            }
        }
    } catch (_) {}

    try {
        if (redisReady()) {
            const keys = await redis.keys(scopedPattern);
            if (keys && keys.length > 0) {
                await redis.del(keys);
            }
        }
    } catch (err) {
        console.warn(`Redis deleteCachePattern error for pattern [${pattern}]:`, err.message);
    }
};

export const getCacheStats = () => {
    const total = cacheStats.hits + cacheStats.misses;
    const hitRate = total > 0 ? `${((cacheStats.hits / total) * 100).toFixed(1)}%` : "N/A";
    return {
        ...cacheStats,
        hitRate,
        memoryCacheSize: memoryCache.size,
        redisConnected: redisReady(),
    };
};

// In-Memory Lock & Idempotency Fallback Maps (for offline/direct DB mode or local resiliency)
const memoryLocks = new Map();
const memoryIdempotency = new Map();

export const acquireLock = async (key, ttlSeconds = 15) => {
    try {
        if (redisReady()) {
            const result = await redis.set(key, "in_progress", { NX: true, EX: ttlSeconds });
            return result === "OK" || result === true;
        }
    } catch (err) {
        console.warn(`Redis acquireLock error for key [${key}]:`, err.message);
    }

    // Resilient In-Memory Lock Fallback
    const now = Date.now();
    const existing = memoryLocks.get(key);
    if (existing && existing > now) {
        return false;
    }
    memoryLocks.set(key, now + ttlSeconds * 1000);
    return true;
};

export const releaseLock = async (key) => {
    try {
        if (redisReady()) {
            await redis.del(key);
        }
    } catch (err) {
        console.warn(`Redis releaseLock error for key [${key}]:`, err.message);
    }
    memoryLocks.delete(key);
};

export const getIdempotencyRecord = async (key) => {
    try {
        if (redisReady()) {
            const data = await redis.get(key);
            if (!data) return null;
            if (typeof data === "string") {
                try {
                    return JSON.parse(data);
                } catch {
                    return data;
                }
            }
            return data;
        }
    } catch (err) {
        console.warn(`Redis getIdempotencyRecord error for key [${key}]:`, err.message);
    }

    const memEntry = memoryIdempotency.get(key);
    if (memEntry) {
        if (Date.now() < memEntry.expiresAt) {
            return memEntry.value;
        }
        memoryIdempotency.delete(key);
    }
    return null;
};

export const setIdempotencyRecord = async (key, responseObj, ttlSeconds = 60) => {
    memoryIdempotency.set(key, {
        value: responseObj,
        expiresAt: Date.now() + ttlSeconds * 1000,
    });
    if (memoryIdempotency.size > 500) {
        const now = Date.now();
        for (const [k, v] of memoryIdempotency.entries()) {
            if (now >= v.expiresAt) memoryIdempotency.delete(k);
        }
    }
    try {
        if (redisReady()) {
            await redis.set(key, JSON.stringify(responseObj), { EX: ttlSeconds });
        }
    } catch (err) {
        console.warn(`Redis setIdempotencyRecord error for key [${key}]:`, err.message);
    }
};

export const redisClient = {
    get isReady() {
        return redisReady();
    },
    kind: redis.kind,
    client: redis,
};

export default redisClient;
