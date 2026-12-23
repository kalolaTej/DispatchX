import { Order } from "../models/order.model.js";
import { Restaurant } from "../models/restaurant.model.js";
import { Rider } from "../models/rider.model.js";
import { RiderOffer } from "../models/riderOffer.model.js";
import {
    ORDER_STATUS,
    OFFER_STATUS,
    OFFER_TTL_SECONDS,
    DISPATCH_MAX_ATTEMPTS
} from "../constant.js";
import { getNearbyRiderCandidates, getRiderLiveLocation } from "./riderLocation.js";
import { enqueueDispatchJob, enqueueOfferExpiryJob } from "./dispatchQueue.js";
import { calculateOrderEta } from "./eta.js";
import { createOrderEvent } from "./orderHelper.js";
import {
    emitOrderUpdate,
    emitOfferToRider,
    emitOfferUpdate,
    emitAdminStatsPing
} from "./socket.js";
import { ApiError } from "./ApiError.js";

const SEARCH_RADII_KM = [5, 10, 20, 40];

// Step 1: Find nearest eligible rider and send a 30-second offer
export const processDispatchJob = async (orderId, attempt = 1) => {
    const order = await Order.findById(orderId);
    if (!order) {
        return { skipped: true, reason: "Order not found" };
    }

    // Only dispatch orders that are READY and not yet assigned
    if (order.status !== ORDER_STATUS.READY || order.assignedRiderId) {
        return { skipped: true, reason: `Order status is ${order.status} or already assigned` };
    }

    // If there is already a live PENDING offer for this order, do not create another one
    const existingPending = await RiderOffer.findOne({
        orderId: order._id,
        status: OFFER_STATUS.PENDING
    });
    if (existingPending) {
        if (existingPending.expiresAt > new Date()) {
            return { skipped: true, reason: "Pending offer already exists", offerId: String(existingPending._id) };
        }
        await handleOfferExpiry(existingPending._id);
    }

    const restaurant = await Restaurant.findById(order.restaurantId);
    if (!restaurant?.location) {
        return { skipped: true, reason: "Restaurant location missing" };
    }

    const excludedSet = new Set((order.rejectedRiderIds || []).map((id) => String(id)));
    let selectedCandidate = null;
    let selectedRider = null;

    // Expand search radius until an eligible rider is found
    for (const radiusKm of SEARCH_RADII_KM) {
        const geoCandidates = await getNearbyRiderCandidates(
            restaurant.location.lat,
            restaurant.location.lng,
            radiusKm,
            80
        );

        const freshIds = geoCandidates
            .map((c) => c.riderId)
            .filter((id) => !excludedSet.has(id));

        if (freshIds.length === 0) continue;

        const riders = await Rider.find({
            _id: { $in: freshIds },
            isActive: true,
            isOnline: true,
            $expr: { $lt: ["$activeOrderCount", "$maxCapacity"] }
        });

        const eligibleMap = new Map(riders.map((r) => [String(r._id), r]));

        // geoCandidates are already sorted nearest-first by Redis GEORADIUS ASC
        for (const candidate of geoCandidates) {
            if (excludedSet.has(candidate.riderId)) continue;
            const riderDoc = eligibleMap.get(candidate.riderId);
            if (riderDoc) {
                selectedCandidate = candidate;
                selectedRider = riderDoc;
                break;
            }
        }

        if (selectedRider) break;
    }

    // No eligible rider available right now -> retry asynchronously with backoff
    if (!selectedRider) {
        const nextAttempt = (order.dispatchAttempts || attempt) + 1;
        await Order.updateOne({ _id: order._id }, { $set: { dispatchAttempts: nextAttempt } });

        if (nextAttempt <= DISPATCH_MAX_ATTEMPTS) {
            const retryDelayMs = Math.min(15000, 3000 + nextAttempt * 1500);
            await enqueueDispatchJob(order._id, nextAttempt, retryDelayMs);
            await createOrderEvent({
                orderId: order._id,
                type: "DISPATCH_RETRY",
                message: `No nearby eligible rider found (attempt ${attempt}). Retrying in ${Math.round(
                    retryDelayMs / 1000
                )}s.`,
                metadata: { attempt, nextAttempt, retryDelayMs }
            });
        } else {
            await createOrderEvent({
                orderId: order._id,
                type: "DISPATCH_EXHAUSTED",
                message: `Max dispatch attempts (${DISPATCH_MAX_ATTEMPTS}) reached. Waiting for admin or new riders.`,
                metadata: { attempt }
            });
        }

        emitAdminStatsPing("dispatch_retry");
        return { offered: false, reason: "No eligible rider available" };
    }

    const expiresAt = new Date(Date.now() + OFFER_TTL_SECONDS * 1000);
    let offer;

    try {
        offer = await RiderOffer.create({
            orderId: order._id,
            riderId: selectedRider._id,
            distanceKm: selectedCandidate.distanceKm,
            status: OFFER_STATUS.PENDING,
            expiresAt,
            attempt
        });
    } catch (error) {
        // Unique partial index `unique_pending_offer_per_order` blocked a concurrent duplicate offer
        if (error?.code === 11000) {
            return { skipped: true, reason: "Concurrent offer creation prevented by unique index" };
        }
        throw error;
    }

    await Order.updateOne(
        { _id: order._id, assignedRiderId: null },
        {
            $set: {
                activeOfferId: offer._id,
                dispatchAttempts: attempt
            }
        }
    );

    // Schedule delayed 30s expiration job in BullMQ
    await enqueueOfferExpiryJob(offer._id, OFFER_TTL_SECONDS * 1000);

    await createOrderEvent({
        orderId: order._id,
        type: "OFFER_CREATED",
        actorRole: "SYSTEM",
        message: `Offered order to rider ${selectedRider.name} (${selectedCandidate.distanceKm} km away). Expires in ${OFFER_TTL_SECONDS}s.`,
        metadata: {
            offerId: String(offer._id),
            riderId: String(selectedRider._id),
            distanceKm: selectedCandidate.distanceKm,
            expiresAt
        }
    });

    emitOfferToRider(selectedRider._id, {
        offer_id: String(offer._id),
        offerId: String(offer._id),
        order_id: String(order._id),
        orderId: String(order._id),
        orderCode: order.orderCode,
        restaurantName: restaurant.name,
        restaurantAddress: restaurant.address,
        restaurantLocation: restaurant.location,
        deliveryAddress: order.deliveryAddress,
        deliveryLocation: order.deliveryLocation,
        total: order.total,
        distanceKm: selectedCandidate.distanceKm,
        status: OFFER_STATUS.PENDING,
        expiresAt: expiresAt.toISOString(),
        ttlSeconds: OFFER_TTL_SECONDS
    });

    emitAdminStatsPing("offer_created");

    return {
        offered: true,
        offerId: String(offer._id),
        riderId: String(selectedRider._id),
        distanceKm: selectedCandidate.distanceKm,
        expiresAt
    };
};

// Step 2: Concurrency-safe offer acceptance (atomic conditional updates + rollback + unique indexes)
export const acceptRiderOffer = async ({ riderId, offerId, actorUser = null }) => {
    const now = new Date();

    // Atomic Step A: Claim the PENDING offer ONLY if it belongs to this rider and has NOT expired
    const claimedOffer = await RiderOffer.findOneAndUpdate(
        {
            _id: offerId,
            riderId,
            status: OFFER_STATUS.PENDING,
            expiresAt: { $gt: now }
        },
        {
            $set: {
                status: OFFER_STATUS.ACCEPTED,
                respondedAt: now
            }
        },
        { new: true }
    );

    if (!claimedOffer) {
        const existing = await RiderOffer.findById(offerId);
        if (!existing) {
            throw new ApiError(404, "Offer not found");
        }
        if (String(existing.riderId) !== String(riderId)) {
            throw new ApiError(403, "This offer does not belong to you");
        }
        if (existing.status === OFFER_STATUS.PENDING && existing.expiresAt <= now) {
            // Mark expired immediately on late acceptance attempt
            await handleOfferExpiry(existing._id);
            throw new ApiError(410, "Offer has expired");
        }
        throw new ApiError(409, `Offer is already ${existing.status.toLowerCase()}`);
    }

    // Atomic Step B: Reserve rider capacity ONLY if rider is online and activeOrderCount < maxCapacity
    const reservedRider = await Rider.findOneAndUpdate(
        {
            _id: riderId,
            isActive: true,
            $expr: { $lt: ["$activeOrderCount", "$maxCapacity"] }
        },
        {
            $inc: { activeOrderCount: 1 }
        },
        { new: true }
    );

    if (!reservedRider) {
        // Roll back Step A
        await RiderOffer.updateOne(
            { _id: claimedOffer._id },
            { $set: { status: OFFER_STATUS.CANCELLED, respondedAt: new Date() } }
        );
        await Order.updateOne(
            { _id: claimedOffer.orderId, activeOfferId: claimedOffer._id },
            {
                $set: { activeOfferId: null },
                $addToSet: { rejectedRiderIds: riderId }
            }
        );
        const orderDoc = await Order.findById(claimedOffer.orderId);
        if (orderDoc && orderDoc.status === ORDER_STATUS.READY && !orderDoc.assignedRiderId) {
            await enqueueDispatchJob(orderDoc._id, (orderDoc.dispatchAttempts || 1) + 1, 200);
        }
        throw new ApiError(409, "Rider has reached maximum delivery capacity");
    }

    // Atomic Step C: Assign order ONLY if it is still READY and unassigned
    const assignedOrder = await Order.findOneAndUpdate(
        {
            _id: claimedOffer.orderId,
            status: ORDER_STATUS.READY,
            assignedRiderId: null
        },
        {
            $set: {
                assignedRiderId: riderId,
                assignedAt: now,
                activeOfferId: null
            }
        },
        { new: true }
    );

    if (!assignedOrder) {
        // Roll back Step B and Step A
        await Rider.updateOne(
            { _id: riderId, activeOrderCount: { $gt: 0 } },
            { $inc: { activeOrderCount: -1 } }
        );
        await RiderOffer.updateOne(
            { _id: claimedOffer._id },
            { $set: { status: OFFER_STATUS.CANCELLED, respondedAt: new Date() } }
        );
        throw new ApiError(409, "Order is already assigned or no longer available");
    }

    // Defensive cleanup: cancel any other pending offers for this order
    await RiderOffer.updateMany(
        {
            orderId: assignedOrder._id,
            _id: { $ne: claimedOffer._id },
            status: OFFER_STATUS.PENDING
        },
        { $set: { status: OFFER_STATUS.CANCELLED, respondedAt: now } }
    );

    // Update initial ETA based on live rider location in Redis
    const [restaurant, liveLoc] = await Promise.all([
        Restaurant.findById(assignedOrder.restaurantId),
        getRiderLiveLocation(riderId)
    ]);

    const eta = calculateOrderEta({
        order: assignedOrder,
        restaurant,
        riderLocation: liveLoc || reservedRider.lastLocation
    });

    assignedOrder.etaMinutes = eta.etaMinutes;
    assignedOrder.estimatedDeliveryAt = eta.estimatedDeliveryAt;
    await assignedOrder.save();

    await createOrderEvent({
        orderId: assignedOrder._id,
        type: "RIDER_ASSIGNED",
        actorId: actorUser?._id || null,
        actorRole: actorUser?.role || "RIDER",
        message: `Rider ${reservedRider.name} accepted the delivery offer. ETA ~${eta.etaMinutes} mins.`,
        metadata: {
            offerId: String(claimedOffer._id),
            riderId: String(riderId),
            etaMinutes: eta.etaMinutes
        }
    });

    emitOfferUpdate(riderId, {
        offerId: String(claimedOffer._id),
        orderId: String(assignedOrder._id),
        status: OFFER_STATUS.ACCEPTED
    });

    emitOrderUpdate(assignedOrder, {
        assignedRider: {
            id: String(reservedRider._id),
            name: reservedRider.name,
            phone: reservedRider.phone,
            vehicleType: reservedRider.vehicleType,
            vehicleNumber: reservedRider.vehicleNumber
        }
    });

    emitAdminStatsPing("offer_accepted");

    return {
        offer: claimedOffer,
        order: assignedOrder,
        rider: reservedRider,
        eta
    };
};

// Step 3: Rider explicitly rejects offer -> immediately dispatch to next rider
export const rejectRiderOffer = async ({ riderId, offerId, actorUser = null }) => {
    const now = new Date();

    const rejectedOffer = await RiderOffer.findOneAndUpdate(
        {
            _id: offerId,
            riderId,
            status: OFFER_STATUS.PENDING
        },
        {
            $set: {
                status: OFFER_STATUS.REJECTED,
                respondedAt: now
            }
        },
        { new: true }
    );

    if (!rejectedOffer) {
        const existing = await RiderOffer.findById(offerId);
        if (!existing) throw new ApiError(404, "Offer not found");
        if (String(existing.riderId) !== String(riderId)) {
            throw new ApiError(403, "This offer does not belong to you");
        }
        throw new ApiError(409, `Offer is already ${existing.status.toLowerCase()}`);
    }

    const order = await Order.findOneAndUpdate(
        { _id: rejectedOffer.orderId },
        {
            $addToSet: { rejectedRiderIds: riderId },
            $set: { activeOfferId: null }
        },
        { new: true }
    );

    await createOrderEvent({
        orderId: rejectedOffer.orderId,
        type: "OFFER_REJECTED",
        actorId: actorUser?._id || null,
        actorRole: actorUser?.role || "RIDER",
        message: "Rider rejected delivery offer. Reassigning to next nearest rider.",
        metadata: { offerId: String(rejectedOffer._id), riderId: String(riderId) }
    });

    emitOfferUpdate(riderId, {
        offerId: String(rejectedOffer._id),
        orderId: String(rejectedOffer.orderId),
        status: OFFER_STATUS.REJECTED
    });

    if (order && order.status === ORDER_STATUS.READY && !order.assignedRiderId) {
        await enqueueDispatchJob(order._id, (order.dispatchAttempts || 1) + 1, 100);
    }

    emitAdminStatsPing("offer_rejected");
    return { offer: rejectedOffer, order };
};

// Step 4: Expire a PENDING offer after 30s -> immediately offer to next rider
export const handleOfferExpiry = async (offerId) => {
    const now = new Date();

    const expiredOffer = await RiderOffer.findOneAndUpdate(
        {
            _id: offerId,
            status: OFFER_STATUS.PENDING,
            expiresAt: { $lte: now }
        },
        {
            $set: {
                status: OFFER_STATUS.EXPIRED,
                respondedAt: now
            }
        },
        { new: true }
    );

    if (!expiredOffer) {
        return { expired: false, reason: "Offer already handled or not yet expired" };
    }

    const order = await Order.findOneAndUpdate(
        { _id: expiredOffer.orderId },
        {
            $addToSet: { rejectedRiderIds: expiredOffer.riderId },
            $set: { activeOfferId: null }
        },
        { new: true }
    );

    await createOrderEvent({
        orderId: expiredOffer.orderId,
        type: "OFFER_EXPIRED",
        actorRole: "SYSTEM",
        message: "Delivery offer expired after 30 seconds. Offering order to next eligible rider.",
        metadata: {
            offerId: String(expiredOffer._id),
            riderId: String(expiredOffer.riderId)
        }
    });

    emitOfferUpdate(expiredOffer.riderId, {
        offerId: String(expiredOffer._id),
        orderId: String(expiredOffer.orderId),
        status: OFFER_STATUS.EXPIRED
    });

    if (order && order.status === ORDER_STATUS.READY && !order.assignedRiderId) {
        await enqueueDispatchJob(order._id, (order.dispatchAttempts || 1) + 1, 100);
    }

    emitAdminStatsPing("offer_expired");
    return { expired: true, offerId: String(expiredOffer._id) };
};

// Safety sweep for any expired PENDING offers (e.g. if a delayed job was missed)
export const sweepExpiredOffers = async () => {
    const expiredDocs = await RiderOffer.find({
        status: OFFER_STATUS.PENDING,
        expiresAt: { $lte: new Date() }
    })
        .select("_id")
        .limit(100);

    const results = [];
    for (const doc of expiredDocs) {
        results.push(await handleOfferExpiry(doc._id));
    }
    return results;
};
