import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { Rider } from "../models/rider.model.js";
import { RiderOffer } from "../models/riderOffer.model.js";
import { Order } from "../models/order.model.js";
import { Restaurant } from "../models/restaurant.model.js";
import { OFFER_STATUS, ORDER_STATUS, USER_ROLES } from "../constant.js";
import {
    updateRiderGeoLocation,
    markRiderOfflineInRedis,
    getRiderLiveLocation
} from "../utils/riderLocation.js";
import { acceptRiderOffer, rejectRiderOffer } from "../utils/dispatchEngine.js";
import { calculateOrderEta } from "../utils/eta.js";
import { formatOrderResponse } from "../utils/orderHelper.js";
import { emitRiderLocationUpdate, emitAdminStatsPing } from "../utils/socket.js";

const ensureRiderAccess = async (riderId, user) => {
    if (!mongoose.isValidObjectId(riderId)) {
        throw new ApiError(400, "Invalid rider ID");
    }
    const rider = await Rider.findById(riderId);
    if (!rider) {
        throw new ApiError(404, "Rider not found");
    }
    if (user.role !== USER_ROLES.ADMIN && String(rider.userId) !== String(user._id)) {
        throw new ApiError(403, "Not authorized to act for this rider");
    }
    return rider;
};

// GET /api/riders (Admin list)
const listRiders = asyncHandler(async (req, res) => {
    const riders = await Rider.find()
        .sort({ isOnline: -1, updatedAt: -1 })
        .populate("userId", "fullName email phone isActive");

    const enriched = await Promise.all(
        riders.map(async (r) => {
            const live = await getRiderLiveLocation(r._id);
            return {
                id: String(r._id),
                _id: String(r._id),
                userId: r.userId?._id ? String(r.userId._id) : String(r.userId),
                name: r.name,
                phone: r.phone,
                vehicleType: r.vehicleType,
                vehicleNumber: r.vehicleNumber,
                isOnline: live ? live.online : r.isOnline,
                maxCapacity: r.maxCapacity,
                activeOrderCount: r.activeOrderCount,
                totalDeliveries: r.totalDeliveries,
                location: live ? { lat: live.lat, lng: live.lng } : r.lastLocation,
                lastUpdatedSecondsAgo: live ? live.ageSeconds : null,
                isFresh: Boolean(live?.isFresh)
            };
        })
    );

    return res.status(200).json(new ApiResponse(200, enriched, "Riders fetched successfully"));
});

// GET /api/riders/me
const getMyRiderProfile = asyncHandler(async (req, res) => {
    const rider = await Rider.findOne({ userId: req.user._id });
    if (!rider) {
        throw new ApiError(404, "Rider profile not found");
    }
    const live = await getRiderLiveLocation(rider._id);
    return res.status(200).json(
        new ApiResponse(
            200,
            {
                ...rider.toObject(),
                id: String(rider._id),
                liveLocation: live
            },
            "Rider profile fetched"
        )
    );
});

// GET /api/riders/:id
const getRiderById = asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
        throw new ApiError(400, "Invalid rider ID");
    }
    const rider = await Rider.findById(req.params.id);
    if (!rider) {
        throw new ApiError(404, "Rider not found");
    }
    const live = await getRiderLiveLocation(rider._id);
    return res.status(200).json(
        new ApiResponse(200, { ...rider.toObject(), id: String(rider._id), liveLocation: live }, "Rider fetched")
    );
});

// PATCH /api/riders/:id/availability
const toggleRiderAvailability = asyncHandler(async (req, res) => {
    const rider = await ensureRiderAccess(req.params.id, req.user);
    const { isOnline, lat, lng } = req.body;

    if (typeof isOnline !== "boolean") {
        throw new ApiError(400, "isOnline boolean is required");
    }

    rider.isOnline = isOnline;
    if (isOnline) {
        const useLat = Number(lat ?? rider.lastLocation?.lat ?? 23.0225);
        const useLng = Number(lng ?? rider.lastLocation?.lng ?? 72.5714);
        rider.lastLocation = { lat: useLat, lng: useLng };
        rider.lastLocationAt = new Date();
        await updateRiderGeoLocation(rider._id, useLat, useLng);
    } else {
        await markRiderOfflineInRedis(rider._id);
    }

    await rider.save();
    emitAdminStatsPing("rider_availability");

    return res.status(200).json(
        new ApiResponse(
            200,
            { id: String(rider._id), isOnline: rider.isOnline, maxCapacity: rider.maxCapacity },
            `Rider is now ${rider.isOnline ? "ONLINE" : "OFFLINE"}`
        )
    );
});

// POST /api/riders/:id/location (Live GPS ping -> Redis GEO, NOT spamming MongoDB)
const updateRiderLocation = asyncHandler(async (req, res) => {
    const rider = await ensureRiderAccess(req.params.id, req.user);
    const lat = Number(req.body.lat);
    const lng = Number(req.body.lng);

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        throw new ApiError(400, "Valid latitude (lat) and longitude (lng) are required");
    }

    // Store high-frequency ping directly in Redis GEO + freshness metadata
    const live = await updateRiderGeoLocation(rider._id, lat, lng);

    // Only write to MongoDB when transitioning from offline -> online
    if (!rider.isOnline) {
        rider.isOnline = true;
        rider.lastLocation = { lat, lng };
        rider.lastLocationAt = new Date();
        await rider.save();
    }

    // Broadcast live location & recalculated ETA to all active orders assigned to this rider
    const activeOrders = await Order.find({
        assignedRiderId: rider._id,
        status: { $in: [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP] }
    }).populate("restaurantId", "location prepTimeMinutes");

    const orderIds = [];
    const etas = {};

    for (const order of activeOrders) {
        const oid = String(order._id);
        orderIds.push(oid);
        const eta = calculateOrderEta({
            order,
            restaurant: order.restaurantId,
            riderLocation: { lat, lng }
        });
        etas[oid] = eta;

        // Update ETA only if it changed meaningfully
        if (order.etaMinutes !== eta.etaMinutes) {
            await Order.updateOne(
                { _id: order._id },
                { $set: { etaMinutes: eta.etaMinutes, estimatedDeliveryAt: eta.estimatedDeliveryAt } }
            );
        }
    }

    emitRiderLocationUpdate({
        riderId: rider._id,
        lat,
        lng,
        orderIds,
        etas
    });

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                riderId: String(rider._id),
                lat: live.lat,
                lng: live.lng,
                updatedAt: live.updatedAt,
                activeOrdersUpdated: orderIds.length
            },
            "Location updated in Redis GEO"
        )
    );
});

// GET /api/riders/:id/location
const getRiderLocation = asyncHandler(async (req, res) => {
    const rider = await Rider.findById(req.params.id);
    if (!rider) {
        throw new ApiError(404, "Rider not found");
    }
    const live = await getRiderLiveLocation(rider._id);
    return res.status(200).json(
        new ApiResponse(
            200,
            live || {
                riderId: String(rider._id),
                lat: rider.lastLocation.lat,
                lng: rider.lastLocation.lng,
                isFresh: false,
                online: false
            },
            "Rider location fetched"
        )
    );
});

// GET /api/riders/:id/offers (Exact mandatory structure: { offers: [{ offer_id, order_id, ... }] })
const getRiderOffers = asyncHandler(async (req, res) => {
    const rider = await ensureRiderAccess(req.params.id, req.user);
    const { status = OFFER_STATUS.PENDING } = req.query;

    const filter = { riderId: rider._id };
    if (status && status !== "ALL") {
        filter.status = status;
        if (status === OFFER_STATUS.PENDING) {
            filter.expiresAt = { $gt: new Date() };
        }
    }

    const offerDocs = await RiderOffer.find(filter)
        .sort({ createdAt: -1 })
        .populate({
            path: "orderId",
            populate: { path: "restaurantId", select: "name address location" }
        });

    const offers = offerDocs.map((o) => {
        const ord = o.orderId;
        return {
            offer_id: String(o._id),
            order_id: ord ? String(ord._id) : null,
            id: String(o._id),
            orderCode: ord?.orderCode || null,
            restaurantName: ord?.restaurantId?.name || null,
            restaurantAddress: ord?.restaurantId?.address || null,
            restaurantLocation: ord?.restaurantId?.location || null,
            deliveryAddress: ord?.deliveryAddress || null,
            deliveryLocation: ord?.deliveryLocation || null,
            total: ord?.total ?? null,
            distanceKm: o.distanceKm,
            isBatched: Boolean(o.isBatched),
            batchedWithOrderId: o.batchedWithOrderId ? String(o.batchedWithOrderId) : null,
            surgeMultiplier: o.surgeMultiplier || 1,
            estimatedBonusPayout: o.estimatedBonusPayout || 0,
            status: o.status,
            expiresAt: o.expiresAt,
            secondsLeft: Math.max(0, Math.ceil((new Date(o.expiresAt).getTime() - Date.now()) / 1000))
        };
    });

    return res.status(200).json({
        success: true,
        statusCode: 200,
        message: "Rider offers fetched successfully",
        offers,
        data: { offers }
    });
});

// POST /api/riders/:id/offers/:offerId/accept
const acceptOffer = asyncHandler(async (req, res) => {
    const rider = await ensureRiderAccess(req.params.id, req.user);
    if (!mongoose.isValidObjectId(req.params.offerId)) {
        throw new ApiError(400, "Invalid offerId");
    }

    const result = await acceptRiderOffer({
        riderId: rider._id,
        offerId: req.params.offerId,
        actorUser: req.user
    });

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                offerId: String(result.offer._id),
                orderId: String(result.order._id),
                status: result.offer.status,
                orderStatus: result.order.status,
                riderActiveOrderCount: result.rider.activeOrderCount,
                riderMaxCapacity: result.rider.maxCapacity,
                etaMinutes: result.eta.etaMinutes
            },
            "Offer accepted and order assigned"
        )
    );
});

// POST /api/riders/:id/offers/:offerId/reject
const rejectOffer = asyncHandler(async (req, res) => {
    const rider = await ensureRiderAccess(req.params.id, req.user);
    if (!mongoose.isValidObjectId(req.params.offerId)) {
        throw new ApiError(400, "Invalid offerId");
    }

    const result = await rejectRiderOffer({
        riderId: rider._id,
        offerId: req.params.offerId,
        actorUser: req.user
    });

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                offerId: String(result.offer._id),
                orderId: String(result.offer.orderId),
                status: result.offer.status
            },
            "Offer rejected; dispatching to next nearest rider"
        )
    );
});

// GET /api/riders/:id/orders
const getRiderAssignedOrders = asyncHandler(async (req, res) => {
    const rider = await ensureRiderAccess(req.params.id, req.user);
    const orders = await Order.find({ assignedRiderId: rider._id })
        .sort({ updatedAt: -1 })
        .limit(50)
        .populate("customerId", "fullName phone")
        .populate("restaurantId", "name address location");

    return res.status(200).json(
        new ApiResponse(200, orders.map(formatOrderResponse), "Rider orders fetched successfully")
    );
});

export {
    listRiders,
    getMyRiderProfile,
    getRiderById,
    toggleRiderAvailability,
    updateRiderLocation,
    getRiderLocation,
    getRiderOffers,
    acceptOffer,
    rejectOffer,
    getRiderAssignedOrders
};
