import crypto from "crypto";
import mongoose from "mongoose";
import request from "supertest";
import dotenv from "dotenv";

dotenv.config({ path: "./.env" });

// Force test database & eval flag before importing app
process.env.DB_NAME = "dispatchx_test";
process.env.ENABLE_EVAL_ENDPOINTS = "true";
process.env.PAYMENT_WEBHOOK_SECRET = "whsec_aiopen_r2_test";

import { app } from "../src/app.js";
import connectDB from "../src/db/index.js";
import { connectRedis, disconnectRedis, getRedisClient } from "../src/db/redis.js";
import { Order } from "../src/models/order.model.js";
import { Rider } from "../src/models/rider.model.js";
import { RiderOffer } from "../src/models/riderOffer.model.js";
import { REDIS_KEYS, OFFER_STATUS } from "../src/constant.js";
import {
    processDispatchJob,
    acceptRiderOffer,
    rejectRiderOffer,
    handleOfferExpiry
} from "../src/utils/dispatchEngine.js";
import { sweepStaleRiders, getNearbyRiderCandidates } from "../src/utils/riderLocation.js";
import { closeDispatchQueue } from "../src/utils/dispatchQueue.js";
import { calculateCitySurge } from "../src/utils/surge.js";
import { createRateLimiter } from "../src/middleware/rateLimit.middleware.js";

const signWebhook = (bodyString, secret = "whsec_aiopen_r2_test", timestamp = Math.floor(Date.now() / 1000)) => {
    const sig = crypto
        .createHmac("sha256", secret)
        .update(Buffer.from(`${timestamp}.${bodyString}`, "utf8"))
        .digest("hex");
    return `t=${timestamp},v1=${sig}`;
};

let servicesAvailable = false;

beforeAll(async () => {
    try {
        await mongoose.connect(
            process.env.MONGODB_URI || "mongodb://127.0.0.1:27017",
            { dbName: "dispatchx_test", serverSelectionTimeoutMS: 5000 }
        );
        const redis = getRedisClient();
        await Promise.race([
            redis.connect(),
            new Promise((_, reject) => setTimeout(() => reject(new Error("Redis timeout")), 3000))
        ]);
        await redis.ping();
        servicesAvailable = true;

        // Clean test DB & Redis keys
        await mongoose.connection.db.dropDatabase();
        await redis.del(REDIS_KEYS.RIDER_GEO, REDIS_KEYS.RIDER_ONLINE_SET);
        await Order.syncIndexes();
        await RiderOffer.syncIndexes();
    } catch (err) {
        console.warn("Skipping integration tests (MongoDB/Redis unavailable):", err.message);
        servicesAvailable = false;
    }
});

afterAll(async () => {
    await closeDispatchQueue().catch(() => {});
    if (servicesAvailable) {
        await mongoose.connection.db.dropDatabase().catch(() => {});
        await disconnectRedis().catch(() => {});
        await mongoose.disconnect().catch(() => {});
    }
});

const maybeIt = (name, fn) =>
    it(name, async () => {
        if (!servicesAvailable) {
            return;
        }
        await fn();
    });

describe("DispatchX Core API & Dispatch Engine", () => {
    let actors;
    let testOrder;

    maybeIt("creates evaluation actors via POST /api/eval/actors", async () => {
        const res = await request(app)
            .post("/api/eval/actors")
            .send({
                riders: 3,
                restaurants: 1,
                customers: 1,
                near: { lat: 23.0225, lng: 72.5714 },
                rider_capacity: 1
            });

        expect(res.status).toBe(201);
        expect(res.body.riders).toHaveLength(3);
        expect(res.body.restaurants).toHaveLength(1);
        expect(res.body.customers).toHaveLength(1);
        expect(res.body.riders[0].token).toBeDefined();
        expect(res.body.riders[0].capacity).toBe(1);
        actors = res.body;
    });

    maybeIt("enforces idempotent order creation with Idempotency-Key", async () => {
        const customer = actors.customers[0];
        const restaurant = actors.restaurants[0];
        const payload = {
            restaurantId: restaurant.id,
            deliveryAddress: "Test Drop, Ahmedabad",
            deliveryLocation: { lat: 23.03, lng: 72.58 },
            items: [{ name: "Paneer Bowl", price: 240, quantity: 1 }]
        };

        const [r1, r2] = await Promise.all([
            request(app)
                .post("/api/orders")
                .set("Authorization", `Bearer ${customer.token}`)
                .set("Idempotency-Key", "idem-key-001")
                .send(payload),
            request(app)
                .post("/api/orders")
                .set("Authorization", `Bearer ${customer.token}`)
                .set("Idempotency-Key", "idem-key-001")
                .send(payload)
        ]);

        expect([200, 201]).toContain(r1.status);
        expect([200, 201]).toContain(r2.status);
        expect(r1.body.id).toBe(r2.body.id);
        expect(r1.body.status).toBe("PLACED");
        expect(r1.body.total).toBe(280);
        testOrder = r1.body;
    });

    maybeIt("blocks restaurant ACCEPTED before payment succeeds", async () => {
        const rest = actors.restaurants[0];
        const res = await request(app)
            .post(`/api/orders/${testOrder.id}/status`)
            .set("Authorization", `Bearer ${rest.token}`)
            .send({ status: "ACCEPTED" });

        expect(res.status).toBe(400);
    });

    maybeIt("rejects invalid webhook signature and accepts valid X-Signature t=...,v1=... webhook once", async () => {
        const bodyObj = {
            id: "evt_test_001",
            type: "payment.succeeded",
            data: {
                order_id: testOrder.id,
                amount: testOrder.total
            }
        };
        const raw = JSON.stringify(bodyObj);

        const badRes = await request(app)
            .post("/api/payments/webhook")
            .set("Content-Type", "application/json")
            .set("X-Signature", "t=1700000000,v1=bad_signature")
            .send(raw);
        expect(badRes.status).toBe(401);

        const ts = Math.floor(Date.now() / 1000);
        const goodSig = signWebhook(raw, "whsec_aiopen_r2_test", ts);

        // Wrong timestamp with same v1 must fail
        const badTsSig = goodSig.replace(`t=${ts}`, `t=${ts + 1}`);
        const badTsRes = await request(app)
            .post("/api/payments/webhook")
            .set("Content-Type", "application/json")
            .set("X-Signature", badTsSig)
            .send(raw);
        expect(badTsRes.status).toBe(401);

        const okRes = await request(app)
            .post("/api/payments/webhook")
            .set("Content-Type", "application/json")
            .set("X-Signature", goodSig)
            .send(raw);
        expect(okRes.status).toBe(200);
        expect(okRes.body.data.paymentStatus).toBe("SUCCEEDED");
        expect(okRes.body.data.orderStatus).toBe("PLACED");

        // Duplicate replay must be ignored idempotently
        const dupRes = await request(app)
            .post("/api/payments/webhook")
            .set("Content-Type", "application/json")
            .set("X-Signature", goodSig)
            .send(raw);
        expect(dupRes.status).toBe(200);
        expect(dupRes.body.data.duplicate).toBe(true);
    });

    maybeIt("selects nearest rider, handles rejection, expiry, and prevents double assignment", async () => {
        const rest = actors.restaurants[0];
        const [r0, r1, r2] = actors.riders;

        // Place riders at known distances from restaurant
        await request(app)
            .post(`/api/riders/${r0.id}/location`)
            .set("Authorization", `Bearer ${r0.token}`)
            .send({ lat: rest.location.lat + 0.001, lng: rest.location.lng });
        await request(app)
            .post(`/api/riders/${r1.id}/location`)
            .set("Authorization", `Bearer ${r1.token}`)
            .send({ lat: rest.location.lat + 0.003, lng: rest.location.lng });
        await request(app)
            .post(`/api/riders/${r2.id}/location`)
            .set("Authorization", `Bearer ${r2.token}`)
            .send({ lat: rest.location.lat + 0.005, lng: rest.location.lng });

        // Transition PLACED -> ACCEPTED -> READY
        const acc = await request(app)
            .post(`/api/orders/${testOrder.id}/status`)
            .set("Authorization", `Bearer ${rest.token}`)
            .send({ status: "ACCEPTED" });
        expect(acc.status).toBe(200);

        const ready = await request(app)
            .post(`/api/orders/${testOrder.id}/status`)
            .set("Authorization", `Bearer ${rest.token}`)
            .send({ status: "READY" });
        expect(ready.status).toBe(200);

        // Run dispatch directly (simulates BullMQ worker)
        const dispatch1 = await processDispatchJob(testOrder.id, 1);
        expect(dispatch1.offered).toBe(true);
        expect(dispatch1.riderId).toBe(r0.id);

        // Check mandatory GET /api/riders/:id/offers shape
        const offersRes = await request(app)
            .get(`/api/riders/${r0.id}/offers`)
            .set("Authorization", `Bearer ${r0.token}`);
        expect(offersRes.status).toBe(200);
        expect(offersRes.body.offers[0].offer_id).toBe(dispatch1.offerId);
        expect(offersRes.body.offers[0].order_id).toBe(testOrder.id);

        // Reject by nearest rider -> should move to next rider (r1)
        await rejectRiderOffer({ riderId: r0.id, offerId: dispatch1.offerId });
        const dispatch2 = await processDispatchJob(testOrder.id, 2);
        expect(dispatch2.offered).toBe(true);
        expect(dispatch2.riderId).toBe(r1.id);

        // Force expire offer -> late accept must fail with 410
        await RiderOffer.updateOne(
            { _id: dispatch2.offerId },
            { $set: { expiresAt: new Date(Date.now() - 1000) } }
        );
        const lateAccept = await request(app)
            .post(`/api/riders/${r1.id}/offers/${dispatch2.offerId}/accept`)
            .set("Authorization", `Bearer ${r1.token}`);
        expect(lateAccept.status).toBe(410);

        // Next dispatch offers to r2
        const dispatch3 = await processDispatchJob(testOrder.id, 3);
        expect(dispatch3.offered).toBe(true);
        expect(dispatch3.riderId).toBe(r2.id);

        // Concurrent double-accept attempts -> exactly 1 succeeds!
        const [a1, a2] = await Promise.all([
            request(app)
                .post(`/api/riders/${r2.id}/offers/${dispatch3.offerId}/accept`)
                .set("Authorization", `Bearer ${r2.token}`),
            request(app)
                .post(`/api/riders/${r2.id}/offers/${dispatch3.offerId}/accept`)
                .set("Authorization", `Bearer ${r2.token}`)
        ]);
        const statuses = [a1.status, a2.status].sort();
        expect(statuses).toEqual([200, 409]);

        const riderDoc = await Rider.findById(r2.id);
        expect(riderDoc.activeOrderCount).toBe(1);
        expect(riderDoc.activeOrderCount).toBeLessThanOrEqual(riderDoc.maxCapacity);
    });

    maybeIt("answers customer support questions grounded in live order data", async () => {
        const cust = actors.customers[0];
        const res = await request(app)
            .post("/api/support/ask")
            .set("Authorization", `Bearer ${cust.token}`)
            .send({ question: "Where is my order?", orderId: testOrder.id });

        expect(res.status).toBe(200);
        expect(res.body.data.answer.toLowerCase()).toContain("ready");
        expect(res.body.data.toolsUsed).toContain("get_order_details");
        expect(res.body.data.delayClassification).toBeDefined();
        expect(res.body.data.delayClassification.category).toBeDefined();
        expect(res.body.data.delayClassification.evidence.status).toBe("READY");
    });

    maybeIt("marks stale riders (>60s without ping) offline and excludes them from dispatch", async () => {
        const redis = getRedisClient();
        const r0 = actors.riders[0];
        const oldTs = Date.now() - 65000;
        await redis.hset(`${REDIS_KEYS.RIDER_META_PREFIX}${r0.id}`, "updatedAt", String(oldTs));

        const stale = await sweepStaleRiders();
        expect(stale).toContain(r0.id);

        const nearby = await getNearbyRiderCandidates(23.0225, 72.5714, 20, 20);
        expect(nearby.map((c) => c.riderId)).not.toContain(r0.id);
    });

    maybeIt("batches 2 orders on the same route to one rider with capacity >= 2", async () => {
        const redis = getRedisClient();
        await redis.del(REDIS_KEYS.RIDER_GEO, REDIS_KEYS.RIDER_ONLINE_SET);
        await Rider.updateMany({}, { $set: { isOnline: false } });

        const batchActors = await request(app)
            .post("/api/eval/actors")
            .send({
                riders: 1,
                restaurants: 1,
                customers: 1,
                near: { lat: 23.05, lng: 72.55 },
                rider_capacity: 2
            });
        expect(batchActors.status).toBe(201);

        const rider = batchActors.body.riders[0];
        const rest = batchActors.body.restaurants[0];
        const cust = batchActors.body.customers[0];

        const orderA = await Order.create({
            orderCode: `TM-BATCH-A-${Date.now()}`,
            customerId: cust.id,
            restaurantId: rest.id,
            items: [{ name: "Biryani", price: 250, quantity: 1 }],
            subtotal: 250,
            deliveryFee: 40,
            total: 290,
            deliveryAddress: "Stop 1",
            deliveryLocation: { lat: rest.location.lat + 0.002, lng: rest.location.lng + 0.002 },
            status: "READY",
            paymentStatus: "SUCCEEDED",
            readyAt: new Date()
        });

        const orderB = await Order.create({
            orderCode: `TM-BATCH-B-${Date.now()}`,
            customerId: cust.id,
            restaurantId: rest.id,
            items: [{ name: "Naan", price: 90, quantity: 1 }],
            subtotal: 90,
            deliveryFee: 40,
            total: 130,
            deliveryAddress: "Stop 2",
            deliveryLocation: { lat: rest.location.lat + 0.003, lng: rest.location.lng + 0.003 },
            status: "READY",
            paymentStatus: "SUCCEEDED",
            readyAt: new Date()
        });

        const dA = await processDispatchJob(orderA._id, 1);
        expect(dA.offered).toBe(true);
        expect(dA.isBatched).toBe(false);
        await acceptRiderOffer({ riderId: rider.id, offerId: dA.offerId });

        const dB = await processDispatchJob(orderB._id, 1);
        expect(dB.offered).toBe(true);
        expect(dB.riderId).toBe(rider.id);
        expect(dB.isBatched).toBe(true);
        expect(dB.batchedWithOrderId).toBe(String(orderA._id));

        await acceptRiderOffer({ riderId: rider.id, offerId: dB.offerId });

        const [updatedA, updatedB, updatedRider] = await Promise.all([
            Order.findById(orderA._id),
            Order.findById(orderB._id),
            Rider.findById(rider.id)
        ]);
        expect(updatedA.batchId).toBeTruthy();
        expect(updatedB.batchId).toBe(updatedA.batchId);
        expect(updatedA.batchSequence).toBe(1);
        expect(updatedB.batchSequence).toBe(2);
        expect(updatedRider.activeOrderCount).toBe(2);
    });

    maybeIt("computes surge multiplier when READY orders exceed available riders", async () => {
        const rest = actors.restaurants[0];
        const cust = actors.customers[0];

        await Order.create({
            orderCode: `TM-SURGE-${Date.now()}`,
            customerId: cust.id,
            restaurantId: rest.id,
            items: [{ name: "Dosa", price: 150, quantity: 1 }],
            subtotal: 150,
            deliveryFee: 40,
            total: 190,
            deliveryAddress: "Surge Addr",
            deliveryLocation: { lat: 23.05, lng: 72.55 },
            status: "READY",
            paymentStatus: "SUCCEEDED",
            readyAt: new Date()
        });

        const surge = await calculateCitySurge();
        expect(surge.isSurge).toBe(true);
        expect(surge.surgeMultiplier).toBeGreaterThan(1);
    });

    maybeIt("enforces rate limiting headers and returns 429 when limit exceeded", async () => {
        const res = await request(app)
            .post("/api/auth/login")
            .send({ email: "nobody@example.com", password: "wrong" });
        expect(res.headers["x-ratelimit-limit"]).toBeDefined();
        expect(res.headers["x-ratelimit-remaining"]).toBeDefined();

        const express = (await import("express")).default;
        const testApp = express();
        testApp.use(
            "/limited",
            createRateLimiter({ windowMs: 60000, max: 2 }),
            (_req, r) => r.json({ ok: true })
        );
        expect((await request(testApp).get("/limited")).status).toBe(200);
        expect((await request(testApp).get("/limited")).status).toBe(200);
        expect((await request(testApp).get("/limited")).status).toBe(429);
    });
});
