import mongoose from "mongoose";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { getRedisClient } from "../db/redis.js";

const healthcheck = asyncHandler(async (req, res) => {
    const mongoReady = mongoose.connection.readyState === 1;
    let redisReady = false;

    try {
        const pong = await getRedisClient().ping();
        redisReady = pong === "PONG";
    } catch {
        redisReady = false;
    }

    const ok = mongoReady && redisReady;

    return res.status(ok ? 200 : 503).json(
        new ApiResponse(
            ok ? 200 : 503,
            {
                service: "DispatchX – Tomato Order Dispatch API",
                mongo: mongoReady ? "connected" : "disconnected",
                redis: redisReady ? "connected" : "disconnected",
                uptimeSeconds: Math.round(process.uptime())
            },
            ok ? "OK" : "Degraded"
        )
    );
});

export { healthcheck };
