import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import swaggerUi from "swagger-ui-express";
import { swaggerSpec } from "./utils/swagger.js";
import { ApiError } from "./utils/ApiError.js";

const app = express();
app.set("trust proxy", 1);

const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);

app.use(
    cors({
        origin: (origin, callback) => {
            const cleanOrigin = origin ? origin.replace(/\/$/, "") : origin;
            if (!cleanOrigin || allowedOrigins.includes("*") || allowedOrigins.includes(cleanOrigin)) {
                return callback(null, true);
            }
            return callback(new Error(`Not allowed by CORS: ${origin}`));
        },
        credentials: true
    })
);

// Preserve rawBody buffer so HMAC-SHA256 payment webhook verification checks exact bytes
app.use(
    express.json({
        limit: "1mb",
        verify: (req, _res, buf) => {
            req.rawBody = buf;
        }
    })
);
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(express.static("public"));
app.use(cookieParser());

// Swagger API docs
app.use("/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// routes import
import healthcheckRouter from "./routes/healthcheck.routes.js";
import authRouter from "./routes/auth.routes.js";
import restaurantRouter from "./routes/restaurant.routes.js";
import menuRouter from "./routes/menu.routes.js";
import orderRouter from "./routes/order.routes.js";
import paymentRouter from "./routes/payment.routes.js";
import riderRouter from "./routes/rider.routes.js";
import supportRouter from "./routes/support.routes.js";
import adminRouter from "./routes/admin.routes.js";
import evalRouter from "./routes/eval.routes.js";

// routes declaration
app.use("/api/health", healthcheckRouter);
app.use("/api/auth", authRouter);
app.use("/api/restaurants", restaurantRouter);
app.use("/api/menu", menuRouter);
app.use("/api/orders", orderRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/riders", riderRouter);
app.use("/api/support", supportRouter);
app.use("/api/admin", adminRouter);
app.use("/api/eval", evalRouter);

// Root info route
app.get("/", (_req, res) => {
    res.status(200).json({
        name: "DispatchX – Real-Time Tomato Order Dispatch & Tracking System",
        tagline: "Smart Dispatch. Faster Delivery. Real-Time Intelligence.",
        docs: "/docs",
        health: "/api/health"
    });
});

// 404 handler
app.use((req, _res, next) => {
    next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
});

// Global JSON error handler (converts ApiError & Mongoose errors cleanly)
app.use((err, _req, res, _next) => {
    let statusCode = err.statusCode || 500;
    let message = err.message || "Internal Server Error";
    let errors = err.errors || [];

    if (err.name === "ValidationError") {
        statusCode = 400;
        errors = Object.values(err.errors).map((e) => e.message);
        message = errors.join(", ") || "Validation failed";
    } else if (err.name === "CastError") {
        statusCode = 400;
        message = `Invalid ${err.path}: ${err.value}`;
    } else if (err.code === 11000) {
        statusCode = 409;
        const field = Object.keys(err.keyPattern || {})[0] || "field";
        message = `Duplicate value for ${field}`;
    }

    return res.status(statusCode).json({
        success: false,
        statusCode,
        message,
        errors
    });
});

export { app };
