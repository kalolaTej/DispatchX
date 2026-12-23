import { Queue } from "bullmq";
import { getRedisConnectionOptions } from "../db/redis.js";
import { QUEUE_NAMES, OFFER_TTL_SECONDS } from "../constant.js";

let dispatchQueue = null;

export const getDispatchQueue = () => {
    if (!dispatchQueue) {
        dispatchQueue = new Queue(QUEUE_NAMES.DISPATCH, {
            connection: getRedisConnectionOptions(),
            defaultJobOptions: {
                attempts: 3,
                backoff: {
                    type: "exponential",
                    delay: 1000
                },
                removeOnComplete: 500,
                removeOnFail: 500
            }
        });
    }
    return dispatchQueue;
};

// Idempotent job enqueueing: same order + attempt won't duplicate
export const enqueueDispatchJob = async (orderId, attempt = 1, delayMs = 0) => {
    const queue = getDispatchQueue();
    const id = String(orderId);
    const jobId = `dispatch-${id}-attempt-${attempt}`;

    try {
        return await queue.add(
            "dispatch-order",
            { orderId: id, attempt },
            {
                jobId,
                delay: delayMs
            }
        );
    } catch (error) {
        // BullMQ throws if a duplicate jobId already exists — safe to ignore
        if (String(error?.message || "").includes("already exists")) {
            return null;
        }
        throw error;
    }
};

export const enqueueOfferExpiryJob = async (offerId, delayMs = OFFER_TTL_SECONDS * 1000) => {
    const queue = getDispatchQueue();
    const id = String(offerId);
    const jobId = `expire-offer-${id}`;

    try {
        return await queue.add(
            "expire-offer",
            { offerId: id },
            {
                jobId,
                delay: delayMs
            }
        );
    } catch (error) {
        if (String(error?.message || "").includes("already exists")) {
            return null;
        }
        throw error;
    }
};

export const closeDispatchQueue = async () => {
    if (dispatchQueue) {
        await dispatchQueue.close();
        dispatchQueue = null;
    }
};
