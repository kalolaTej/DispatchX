import { Worker } from "bullmq";
import { getRedisConnectionOptions } from "../db/redis.js";
import { QUEUE_NAMES } from "../constant.js";
import { processDispatchJob, handleOfferExpiry, sweepExpiredOffers } from "./dispatchEngine.js";
import { sweepStaleRiders } from "./riderLocation.js";

let worker = null;
let sweepTimer = null;

export const startDispatchWorker = () => {
    if (worker) return worker;

    worker = new Worker(
        QUEUE_NAMES.DISPATCH,
        async (job) => {
            if (job.name === "dispatch-order") {
                return await processDispatchJob(job.data.orderId, job.data.attempt || 1);
            }
            if (job.name === "expire-offer") {
                return await handleOfferExpiry(job.data.offerId);
            }
            return { ignored: true };
        },
        {
            connection: getRedisConnectionOptions(),
            concurrency: Number(process.env.DISPATCH_WORKER_CONCURRENCY || 8)
        }
    );

    worker.on("failed", (job, err) => {
        console.error(`Dispatch job ${job?.id} (${job?.name}) failed:`, err?.message);
    });

    worker.on("error", (err) => {
        console.error("Dispatch worker error:", err?.message);
    });

    // Periodic lightweight safety sweep every 10 seconds:
    // 1. Mark riders offline if no location ping in >60s
    // 2. Expire any overdue PENDING offers and re-dispatch
    sweepTimer = setInterval(async () => {
        try {
            await sweepStaleRiders();
            await sweepExpiredOffers();
        } catch (err) {
            console.error("Dispatch sweep error:", err?.message);
        }
    }, 10000);

    console.log("BullMQ dispatch worker started...");
    return worker;
};

export const stopDispatchWorker = async () => {
    if (sweepTimer) {
        clearInterval(sweepTimer);
        sweepTimer = null;
    }
    if (worker) {
        await worker.close();
        worker = null;
    }
};
