import { getRedisClient } from "../db/redis.js";
import { REDIS_KEYS, RIDER_STALE_SECONDS } from "../constant.js";
import { Rider } from "../models/rider.model.js";

// Store live rider coordinates in Redis GEO (NOT every ping in MongoDB)
export const updateRiderGeoLocation = async (riderId, lat, lng) => {
    const redis = getRedisClient();
    const id = String(riderId);
    const now = Date.now();
    const metaKey = `${REDIS_KEYS.RIDER_META_PREFIX}${id}`;

    const pipeline = redis.pipeline();
    pipeline.geoadd(REDIS_KEYS.RIDER_GEO, Number(lng), Number(lat), id);
    pipeline.hset(metaKey, {
        lat: String(lat),
        lng: String(lng),
        updatedAt: String(now),
        online: "1"
    });
    // Expire freshness metadata automatically after stale window + small buffer
    pipeline.expire(metaKey, RIDER_STALE_SECONDS * 5);
    pipeline.sadd(REDIS_KEYS.RIDER_ONLINE_SET, id);
    await pipeline.exec();

    return { riderId: id, lat: Number(lat), lng: Number(lng), updatedAt: new Date(now) };
};

export const markRiderOfflineInRedis = async (riderId) => {
    const redis = getRedisClient();
    const id = String(riderId);
    const metaKey = `${REDIS_KEYS.RIDER_META_PREFIX}${id}`;

    const pipeline = redis.pipeline();
    pipeline.zrem(REDIS_KEYS.RIDER_GEO, id);
    pipeline.srem(REDIS_KEYS.RIDER_ONLINE_SET, id);
    pipeline.hset(metaKey, "online", "0");
    await pipeline.exec();
};

export const getRiderLiveLocation = async (riderId) => {
    const redis = getRedisClient();
    const id = String(riderId);
    const meta = await redis.hgetall(`${REDIS_KEYS.RIDER_META_PREFIX}${id}`);

    if (!meta || !meta.lat || !meta.lng || !meta.updatedAt) {
        return null;
    }

    const updatedAtMs = Number(meta.updatedAt);
    const ageSeconds = Math.round((Date.now() - updatedAtMs) / 1000);
    const isFresh = ageSeconds <= RIDER_STALE_SECONDS;

    return {
        riderId: id,
        lat: Number(meta.lat),
        lng: Number(meta.lng),
        updatedAt: new Date(updatedAtMs),
        ageSeconds,
        isFresh,
        online: meta.online === "1" && isFresh
    };
};

// Search Redis GEO near a point and return riders sorted by nearest first
export const getNearbyRiderCandidates = async (lat, lng, radiusKm = 5, count = 50) => {
    const redis = getRedisClient();
    const results = await redis.georadius(
        REDIS_KEYS.RIDER_GEO,
        Number(lng),
        Number(lat),
        radiusKm,
        "km",
        "WITHDIST",
        "WITHCOORD",
        "ASC",
        "COUNT",
        count
    );

    if (!results || results.length === 0) {
        return [];
    }

    const now = Date.now();
    const staleMs = RIDER_STALE_SECONDS * 1000;
    const pipeline = redis.pipeline();

    for (const [riderId] of results) {
        pipeline.hgetall(`${REDIS_KEYS.RIDER_META_PREFIX}${riderId}`);
    }

    const metaReplies = await pipeline.exec();
    const candidates = [];

    for (let i = 0; i < results.length; i++) {
        const [riderId, distanceStr, coord] = results[i];
        const meta = metaReplies[i]?.[1] || {};
        const updatedAtMs = Number(meta.updatedAt || 0);
        const isFresh = updatedAtMs > 0 && now - updatedAtMs <= staleMs;
        const isOnline = meta.online === "1" && isFresh;

        if (!isOnline) continue;

        candidates.push({
            riderId: String(riderId),
            distanceKm: Number(Number(distanceStr).toFixed(2)),
            lat: Number(meta.lat || coord?.[1]),
            lng: Number(meta.lng || coord?.[0]),
            updatedAt: new Date(updatedAtMs)
        });
    }

    return candidates;
};

// Sweep riders who have not sent a location update for >60s and mark them offline
export const sweepStaleRiders = async () => {
    const redis = getRedisClient();
    const riderIds = await redis.smembers(REDIS_KEYS.RIDER_ONLINE_SET);
    if (!riderIds || riderIds.length === 0) return [];

    const staleIds = [];
    const now = Date.now();
    const staleMs = RIDER_STALE_SECONDS * 1000;

    const pipeline = redis.pipeline();
    for (const id of riderIds) {
        pipeline.hgetall(`${REDIS_KEYS.RIDER_META_PREFIX}${id}`);
    }
    const metaReplies = await pipeline.exec();

    for (let i = 0; i < riderIds.length; i++) {
        const id = riderIds[i];
        const meta = metaReplies[i]?.[1] || {};
        const updatedAtMs = Number(meta.updatedAt || 0);

        if (!updatedAtMs || now - updatedAtMs > staleMs || meta.online !== "1") {
            staleIds.push(id);
        }
    }

    if (staleIds.length > 0) {
        const cleanup = redis.pipeline();
        for (const id of staleIds) {
            cleanup.zrem(REDIS_KEYS.RIDER_GEO, id);
            cleanup.srem(REDIS_KEYS.RIDER_ONLINE_SET, id);
            cleanup.hset(`${REDIS_KEYS.RIDER_META_PREFIX}${id}`, "online", "0");
        }
        await cleanup.exec();

        await Rider.updateMany(
            { _id: { $in: staleIds }, isOnline: true },
            { $set: { isOnline: false } }
        );
    }

    return staleIds;
};
