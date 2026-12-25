// Simple fixed-window in-memory rate limiter middleware (no extra package or Redis spam)
export const createRateLimiter = ({
    windowMs = 60 * 1000,
    max = 60,
    message = "Too many requests. Please try again later.",
    skip = null
} = {}) => {
    const hits = new Map();

    // Clean up expired windows periodically so memory stays small
    const cleanup = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of hits.entries()) {
            if (entry.resetAt <= now) {
                hits.delete(key);
            }
        }
    }, windowMs);
    cleanup.unref?.();

    return (req, res, next) => {
        if (skip && skip(req)) {
            return next();
        }

        const now = Date.now();
        const key = `${req.ip || req.socket?.remoteAddress || "unknown"}:${req.baseUrl || ""}`;
        let entry = hits.get(key);

        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            hits.set(key, entry);
        }

        entry.count += 1;

        const remaining = Math.max(0, max - entry.count);
        const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

        res.setHeader("X-RateLimit-Limit", String(max));
        res.setHeader("X-RateLimit-Remaining", String(remaining));
        res.setHeader("X-RateLimit-Reset", String(Math.ceil(entry.resetAt / 1000)));

        if (entry.count > max) {
            res.setHeader("Retry-After", String(retryAfterSec));
            return res.status(429).json({
                success: false,
                statusCode: 429,
                message,
                errors: [`Rate limit exceeded. Retry in ${retryAfterSec}s.`]
            });
        }

        return next();
    };
};
