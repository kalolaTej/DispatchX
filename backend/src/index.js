import http from "http";
import dotenv from "dotenv";
dotenv.config({ path: "./.env" });

import connectDB from "./db/index.js";
import { connectRedis, disconnectRedis } from "./db/redis.js";
import { app } from "./app.js";
import { initSocket } from "./utils/socket.js";
import { startDispatchWorker, stopDispatchWorker } from "./utils/dispatchWorker.js";
import { closeDispatchQueue } from "./utils/dispatchQueue.js";

const REQUIRED_ENV = [
    "MONGODB_URI",
    "REDIS_URL",
    "ACCESS_TOKEN_SECRET",
    "REFRESH_TOKEN_SECRET",
    "PAYMENT_WEBHOOK_SECRET"
];

const validateEnv = () => {
    const missing = REQUIRED_ENV.filter((key) => !process.env[key] || !String(process.env[key]).trim());
    if (missing.length > 0) {
        console.error(`Missing required environment variables: ${missing.join(", ")}`);
        process.exit(1);
    }
};

const PORT = process.env.PORT || 8000;

const startServer = async () => {
    validateEnv();
    await connectDB();
    await connectRedis();

    const server = http.createServer(app);
    initSocket(server);
    startDispatchWorker();

    server.listen(PORT, () => {
        console.log(`\nDispatchX (Tomato) server is running on http://localhost:${PORT}`);
        console.log(`Swagger docs available at http://localhost:${PORT}/docs\n`);
    });

    const shutdown = async () => {
        console.log("\nShutting down DispatchX gracefully...");
        await stopDispatchWorker();
        await closeDispatchQueue();
        await disconnectRedis();
        server.close(() => process.exit(0));
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
};

startServer().catch((error) => {
    console.error("DispatchX startup failed:", error);
    process.exit(1);
});
