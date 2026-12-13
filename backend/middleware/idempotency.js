import crypto from "crypto";
import {
    acquireLock,
    releaseLock,
    getIdempotencyRecord,
    setIdempotencyRecord,
} from "../redis.js";
import { extractToken } from "./cookies.js";

/**
 * Global Idempotency & Concurrency Mutex Middleware
 * Protects mutating requests (POST, PUT, PATCH, DELETE) against duplicate submissions & race conditions
 * while strictly isolating user sessions to prevent IP cross-talk behind NAT/proxies (SEC-2.3).
 */
export const idempotencyMiddleware = async (req, res, next) => {
    // Only intercept state-mutating HTTP methods; never cache/replay auth endpoints (preserves Set-Cookie/Clear-Cookie)
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        return next();
    }
    if ((req.originalUrl || "").startsWith("/api/auth/")) {
        return next();
    }

    const clientKey = req.headers["x-idempotency-key"];
    const token = extractToken(req);
    const ip = req.ip || req.socket?.remoteAddress || "client";

    // Bind identity to prevent cross-talk behind shared NAT / proxies (SEC-2.3)
    const userIdentifier = token
        ? `user:${crypto.createHash("sha256").update(token).digest("hex").slice(0, 16)}`
        : `ip:${ip}`;
    const selectedTenant = `company:${req.headers["x-company-id"] || "default"}:location:${req.headers["x-location-id"] || "default"}`;

    let signature;
    let shouldCacheReplay = false;

    if (clientKey) {
        // Explicit client key: eligible for replay caching scoped to user identity
        signature = `key:${userIdentifier}:${selectedTenant}:${clientKey}`;
        shouldCacheReplay = true;
    } else {
        const bodyStr = req.body
            ? typeof req.body === "string"
                ? req.body.substring(0, 10000)
                : JSON.stringify(req.body).substring(0, 10000)
            : "";
        const bodyHash = crypto
            .createHash("sha256")
            .update(`${req.method}:${req.originalUrl}:${bodyStr}`)
            .digest("hex");

        signature = `hash:${userIdentifier}:${selectedTenant}:${bodyHash}`;
        // Without an explicit X-Idempotency-Key, guard concurrent in-flight duplicates only (allow intentional sequential repeats)
        shouldCacheReplay = false;
    }

    const lockKey = `garage:lock:idempotency:${signature}`;
    const resultKey = `garage:result:idempotency:${signature}`;

    try {
        // Step 1: Check if this exact request already completed and cached its response
        if (shouldCacheReplay) {
            const cachedResponse = await getIdempotencyRecord(resultKey);
            if (cachedResponse && cachedResponse.status && cachedResponse.body) {
                res.setHeader("X-Idempotent-Replay", "true");
                return res.status(cachedResponse.status).json(cachedResponse.body);
            }
        }

        // Step 2: Acquire atomic distributed execution lock (TTL: 15 seconds)
        const acquired = await acquireLock(lockKey, 15);
        if (!acquired) {
            console.warn(`[IDEMPOTENCY] Blocked duplicate in-flight request: ${req.method} ${req.originalUrl}`);
            return res.status(409).json({
                success: false,
                duplicate: true,
                error: "A request for this operation is already being processed. Please wait.",
            });
        }

        // Step 3: Save idempotency record before releasing lock; ensure aborted/error responses release lock
        const originalJson = res.json.bind(res);
        const originalSend = res.send.bind(res);

        let isCompleted = false;
        let lockReleased = false;
        const releaseSafe = async () => {
            if (lockReleased) return;
            lockReleased = true;
            await releaseLock(lockKey);
        };

        const finalize = async (body, isJson = true) => {
            if (isCompleted) return;
            isCompleted = true;

            try {
                if (shouldCacheReplay && res.statusCode >= 200 && res.statusCode < 400) {
                    let parsedBody = body;
                    if (typeof body === "string" && isJson) {
                        try {
                            parsedBody = JSON.parse(body);
                        } catch {}
                    }
                    await setIdempotencyRecord(resultKey, { status: res.statusCode, body: parsedBody }, 60);
                }
            } catch (err) {
                console.warn("[IDEMPOTENCY] Cache error:", err.message);
            } finally {
                await releaseSafe();
            }
        };

        res.once("close", () => {
            if (!isCompleted) {
                releaseSafe().catch(() => {});
            }
        });

        res.json = function (body) {
            Promise.resolve(finalize(body, true)).catch(() => {});
            return originalJson(body);
        };

        res.send = function (body) {
            Promise.resolve(finalize(body, false)).catch(() => {});
            return originalSend(body);
        };

        next();
    } catch (err) {
        console.error("[IDEMPOTENCY] Middleware exception:", err);
        next();
    }
};

export default idempotencyMiddleware;
