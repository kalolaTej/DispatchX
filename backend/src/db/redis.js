import Redis from "ioredis";

let redisClient = null;

export const getRedisConnectionOptions = () => {
    const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";
    const parsed = new URL(redisUrl);

    return {
        host: parsed.hostname || "127.0.0.1",
        port: Number(parsed.port || 6379),
        username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
        password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
        db: parsed.pathname && parsed.pathname !== "/" ? Number(parsed.pathname.slice(1)) : 0,
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
        family: 0,
        tls: parsed.protocol === "rediss:" ? {} : undefined
    };
};

export const getRedisClient = () => {
    if (!redisClient) {
        const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";
        redisClient = new Redis(redisUrl, {
            maxRetriesPerRequest: null,
            enableReadyCheck: false,
            lazyConnect: true,
            family: 0,
            tls: redisUrl.startsWith("rediss://") ? {} : undefined
        });

        redisClient.on("connect", () => {
            console.log("Redis connected...");
        });

        redisClient.on("error", (error) => {
            console.error("Redis error:", error.message);
        });
    }

    return redisClient;
};

export const connectRedis = async () => {
    const client = getRedisClient();
    if (client.status === "wait" || client.status === "close") {
        await client.connect();
    }
    return client;
};

export const disconnectRedis = async () => {
    if (redisClient) {
        await redisClient.quit();
        redisClient = null;
    }
};
