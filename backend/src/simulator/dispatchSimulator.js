import dotenv from "dotenv";
dotenv.config({ path: "./.env" });

import connectDB from "../db/index.js";
import { connectRedis, disconnectRedis } from "../db/redis.js";
import { User } from "../models/user.model.js";
import { Restaurant } from "../models/restaurant.model.js";
import { Order } from "../models/order.model.js";
import { Rider } from "../models/rider.model.js";
import { RiderOffer } from "../models/riderOffer.model.js";
import {
    USER_ROLES,
    ORDER_STATUS,
    PAYMENT_STATUS,
    OFFER_STATUS,
    DEFAULT_CITY_CENTER
} from "../constant.js";
import { updateRiderGeoLocation } from "../utils/riderLocation.js";
import {
    processDispatchJob,
    acceptRiderOffer,
    rejectRiderOffer,
    handleOfferExpiry
} from "../utils/dispatchEngine.js";
import { generateOrderCode } from "../utils/orderHelper.js";
import { closeDispatchQueue } from "../utils/dispatchQueue.js";

const RIDER_COUNT = Number(process.env.SIM_RIDERS || 100);
const ORDER_COUNT = Number(process.env.SIM_ORDERS || 300);
const DURATION_SECONDS = Number(process.env.SIM_DURATION_SECONDS || 120);
const RIDER_CAPACITY = Number(process.env.SIM_RIDER_CAPACITY || 4);

const offset = (max = 0.025) => (Math.random() - 0.5) * 2 * max;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const percentile = (sorted, p) => {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
    return sorted[idx];
};

const runSimulator = async () => {
    console.log(`\n=== DispatchX Simulator ===`);
    console.log(`Riders: ${RIDER_COUNT} | Orders: ${ORDER_COUNT} | Window: ${DURATION_SECONDS}s | Capacity: ${RIDER_CAPACITY}\n`);

    await connectDB();
    await connectRedis();

    const tag = `sim_${Date.now().toString(36)}`;
    const riderDocs = [];
    const restaurantDocs = [];
    const customerDocs = [];

    // 1. Seed 5 simulation restaurants
    for (let i = 0; i < 5; i++) {
        const owner = await User.create({
            username: `${tag}_rest_${i}`,
            email: `${tag}_rest_${i}@sim.tomato`,
            fullName: `Sim Restaurant Owner ${i}`,
            role: USER_ROLES.RESTAURANT,
            password: "SimPassword123!"
        });
        const rest = await Restaurant.create({
            ownerId: owner._id,
            name: `Sim Tomato Kitchen ${i + 1}`,
            address: `Zone ${i + 1}, Ahmedabad`,
            location: {
                lat: DEFAULT_CITY_CENTER.lat + offset(0.015),
                lng: DEFAULT_CITY_CENTER.lng + offset(0.015)
            }
        });
        restaurantDocs.push(rest);
    }

    // 2. Seed 100 riders online in Redis GEO
    for (let i = 0; i < RIDER_COUNT; i++) {
        const lat = DEFAULT_CITY_CENTER.lat + offset(0.025);
        const lng = DEFAULT_CITY_CENTER.lng + offset(0.025);
        const user = await User.create({
            username: `${tag}_rider_${i}`,
            email: `${tag}_rider_${i}@sim.tomato`,
            fullName: `Sim Rider ${i + 1}`,
            role: USER_ROLES.RIDER,
            password: "SimPassword123!"
        });
        const rider = await Rider.create({
            userId: user._id,
            name: user.fullName,
            isOnline: true,
            maxCapacity: RIDER_CAPACITY,
            activeOrderCount: 0,
            lastLocation: { lat, lng },
            lastLocationAt: new Date()
        });
        await updateRiderGeoLocation(rider._id, lat, lng);
        riderDocs.push({ doc: rider, lat, lng });
    }

    // 3. Seed 20 customers
    for (let i = 0; i < 20; i++) {
        const user = await User.create({
            username: `${tag}_cust_${i}`,
            email: `${tag}_cust_${i}@sim.tomato`,
            fullName: `Sim Customer ${i + 1}`,
            role: USER_ROLES.CUSTOMER,
            password: "SimPassword123!"
        });
        customerDocs.push(user);
    }

    // Keep rider GPS moving every 5 seconds during the simulation
    const movementTimer = setInterval(async () => {
        await Promise.all(
            riderDocs.map(async (r) => {
                r.lat += offset(0.0012);
                r.lng += offset(0.0012);
                await updateRiderGeoLocation(r.doc._id, r.lat, r.lng);
            })
        );
    }, 5000);

    const startMs = Date.now();
    const intervalMs = Math.max(20, Math.floor((DURATION_SECONDS * 1000) / ORDER_COUNT));
    const latenciesMs = [];
    const createdOrderIds = [];
    let assignedCount = 0;
    let failedCount = 0;
    let rejectCount = 0;
    let expireCount = 0;

    // 4. Fire 300 orders over DURATION_SECONDS with concurrent dispatch + accept/reject/expire
    const tasks = [];
    for (let i = 0; i < ORDER_COUNT; i++) {
        const launch = async () => {
            const rest = restaurantDocs[i % restaurantDocs.length];
            const cust = customerDocs[i % customerDocs.length];
            const now = new Date();

            const order = await Order.create({
                orderCode: generateOrderCode(),
                customerId: cust._id,
                restaurantId: rest._id,
                items: [{ name: "Sim Biryani", price: 250, quantity: 1 }],
                subtotal: 250,
                deliveryFee: 40,
                total: 290,
                deliveryAddress: `Sim Addr ${i}`,
                deliveryLocation: {
                    lat: rest.location.lat + offset(0.015),
                    lng: rest.location.lng + offset(0.015)
                },
                status: ORDER_STATUS.READY,
                paymentStatus: PAYMENT_STATUS.SUCCEEDED,
                idempotencyKey: `${tag}_order_${i}`,
                placedAt: now,
                paidAt: now,
                acceptedAt: now,
                readyAt: now
            });
            createdOrderIds.push(order._id);

            const readyMs = Date.now();

            // Up to 5 dispatch attempts handling simulated rejections/expiries
            for (let attempt = 1; attempt <= 5; attempt++) {
                const res = await processDispatchJob(order._id, attempt);
                if (!res?.offered) {
                    await sleep(100);
                    continue;
                }

                const roll = Math.random();
                if (roll < 0.12) {
                    // Simulate rider rejection
                    rejectCount++;
                    await rejectRiderOffer({ riderId: res.riderId, offerId: res.offerId }).catch(() => {});
                    continue;
                } else if (roll < 0.2) {
                    // Simulate 30s expiry
                    expireCount++;
                    await RiderOffer.updateOne(
                        { _id: res.offerId },
                        { $set: { expiresAt: new Date(Date.now() - 1000) } }
                    );
                    await handleOfferExpiry(res.offerId);
                    continue;
                } else {
                    try {
                        await acceptRiderOffer({ riderId: res.riderId, offerId: res.offerId });
                        assignedCount++;
                        latenciesMs.push(Date.now() - readyMs);
                        return;
                    } catch {
                        continue;
                    }
                }
            }
            failedCount++;
        };

        tasks.push(launch());
        if (i < ORDER_COUNT - 1) {
            await sleep(intervalMs);
        }
    }

    await Promise.all(tasks);
    clearInterval(movementTimer);

    const totalElapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);
    latenciesMs.sort((a, b) => a - b);

    // 5. Verify hard correctness invariants straight from MongoDB
    const simRiderIds = riderDocs.map((r) => r.doc._id);
    const capacityViolations = await Rider.countDocuments({
        _id: { $in: simRiderIds },
        $expr: { $gt: ["$activeOrderCount", "$maxCapacity"] }
    });
    const doubleAssigned = await RiderOffer.aggregate([
        { $match: { orderId: { $in: createdOrderIds }, status: OFFER_STATUS.ACCEPTED } },
        { $group: { _id: "$orderId", count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } }
    ]);

    const avgLatency =
        latenciesMs.length > 0
            ? Math.round(latenciesMs.reduce((a, b) => a + b, 0) / latenciesMs.length)
            : 0;

    console.log(`\n--- Actual Measured Simulator Results ---`);
    console.log(`Elapsed time:        ${totalElapsedSec}s`);
    console.log(`Orders processed:    ${ORDER_COUNT}`);
    console.log(`Assigned orders:     ${assignedCount} (${((assignedCount / ORDER_COUNT) * 100).toFixed(1)}%)`);
    console.log(`Unassigned/failed:   ${failedCount}`);
    console.log(`Simulated rejects:   ${rejectCount}`);
    console.log(`Simulated expiries:  ${expireCount}`);
    console.log(`Dispatch latency:    avg=${avgLatency}ms | p50=${percentile(latenciesMs, 50)}ms | p95=${percentile(latenciesMs, 95)}ms`);
    console.log(`Double assignments:  ${doubleAssigned.length} (required: 0)`);
    console.log(`Capacity violations: ${capacityViolations} (required: 0)\n`);

    await closeDispatchQueue();
    await disconnectRedis();
    process.exit(doubleAssigned.length === 0 && capacityViolations === 0 ? 0 : 1);
};

runSimulator().catch((err) => {
    console.error("Simulator failed:", err);
    process.exit(1);
});
