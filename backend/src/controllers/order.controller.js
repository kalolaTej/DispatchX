import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { Order } from "../models/order.model.js";
import { OrderEvent } from "../models/orderEvent.model.js";
import { Restaurant } from "../models/restaurant.model.js";
import { MenuItem } from "../models/menuItem.model.js";
import { Rider } from "../models/rider.model.js";
import { RiderOffer } from "../models/riderOffer.model.js";
import {
    ORDER_STATUS,
    PAYMENT_STATUS,
    OFFER_STATUS,
    USER_ROLES,
    ALLOWED_ORDER_TRANSITIONS,
    DELIVERY_FEE,
    DEFAULT_CITY_CENTER
} from "../constant.js";
import { createOrderEvent, formatOrderResponse, generateOrderCode } from "../utils/orderHelper.js";
import { enqueueDispatchJob } from "../utils/dispatchQueue.js";
import { calculateOrderEta } from "../utils/eta.js";
import { getRiderLiveLocation } from "../utils/riderLocation.js";
import { addSseSubscriber, emitOrderUpdate, emitAdminStatsPing } from "../utils/socket.js";

const loadPopulatedOrder = async (id) => {
    return await Order.findById(id)
        .populate("customerId", "fullName email phone")
        .populate("restaurantId", "name address location cuisine ownerId")
        .populate("assignedRiderId", "name phone vehicleType vehicleNumber lastLocation lastLocationAt");
};

const canViewOrder = async (order, user) => {
    if (!order || !user) return false;
    if (user.role === USER_ROLES.ADMIN) return true;
    if (user.role === USER_ROLES.CUSTOMER) {
        return String(order.customerId?._id || order.customerId) === String(user._id);
    }
    if (user.role === USER_ROLES.RESTAURANT) {
        const restOwnerId = order.restaurantId?.ownerId;
        if (restOwnerId) return String(restOwnerId) === String(user._id);
        const rest = await Restaurant.findById(order.restaurantId);
        return rest && String(rest.ownerId) === String(user._id);
    }
    if (user.role === USER_ROLES.RIDER) {
        const rider = await Rider.findOne({ userId: user._id });
        if (!rider) return false;
        if (String(order.assignedRiderId?._id || order.assignedRiderId) === String(rider._id)) {
            return true;
        }
        const offer = await RiderOffer.findOne({ orderId: order._id, riderId: rider._id });
        return Boolean(offer);
    }
    return false;
};

// POST /api/orders (requires Idempotency-Key header or body field)
const createOrder = asyncHandler(async (req, res) => {
    const idempotencyKey =
        req.header("Idempotency-Key") ||
        req.header("idempotency-key") ||
        req.body?.idempotencyKey;

    if (!idempotencyKey || !String(idempotencyKey).trim()) {
        throw new ApiError(400, "Idempotency-Key header is required");
    }

    const key = String(idempotencyKey).trim();
    const customerId = req.user._id;

    // 1. Check for existing order created with the same Idempotency-Key
    const existingOrder = await Order.findOne({ customerId, idempotencyKey: key });
    if (existingOrder) {
        const populated = await loadPopulatedOrder(existingOrder._id);
        const formatted = formatOrderResponse(populated);
        return res.status(200).json({
            ...new ApiResponse(200, formatted, "Existing order returned (idempotent replay)"),
            id: formatted.id,
            status: formatted.status,
            total: formatted.total,
            idempotentReplay: true
        });
    }

    const restaurantId = req.body.restaurantId || req.body.restaurant_id;
    const rawItems = req.body.items || [];
    const deliveryAddress = req.body.deliveryAddress || req.user.address || "Navrangpura, Ahmedabad";
    const deliveryLocation = {
        lat: Number(req.body.deliveryLocation?.lat ?? req.user.location?.lat ?? DEFAULT_CITY_CENTER.lat + 0.01),
        lng: Number(req.body.deliveryLocation?.lng ?? req.user.location?.lng ?? DEFAULT_CITY_CENTER.lng + 0.01)
    };

    if (!restaurantId || !mongoose.isValidObjectId(restaurantId)) {
        throw new ApiError(400, "Valid restaurantId is required");
    }

    if (!Array.isArray(rawItems) || rawItems.length === 0) {
        throw new ApiError(400, "Order must contain at least one food item");
    }

    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) {
        throw new ApiError(404, "Restaurant not found");
    }

    // Build authoritative order items
    const items = [];
    let subtotal = 0;

    for (const raw of rawItems) {
        const quantity = Number(raw.quantity || 1);
        if (!Number.isFinite(quantity) || quantity < 1) {
            throw new ApiError(400, "Item quantity must be at least 1");
        }

        if (raw.menuItemId && mongoose.isValidObjectId(raw.menuItemId)) {
            const menuDoc = await MenuItem.findOne({
                _id: raw.menuItemId,
                restaurantId: restaurant._id
            });
            if (!menuDoc) {
                throw new ApiError(404, `Menu item ${raw.menuItemId} not found in this restaurant`);
            }
            items.push({
                menuItemId: menuDoc._id,
                name: menuDoc.name,
                price: menuDoc.price,
                quantity
            });
            subtotal += menuDoc.price * quantity;
        } else {
            const price = Number(raw.price);
            if (!raw.name || !Number.isFinite(price) || price < 0) {
                throw new ApiError(400, "Each item must have a valid menuItemId or name + price");
            }
            items.push({
                name: String(raw.name).trim(),
                price,
                quantity
            });
            subtotal += price * quantity;
        }
    }

    const deliveryFee = req.body.deliveryFee !== undefined ? Number(req.body.deliveryFee) : DELIVERY_FEE;
    const total = Number((subtotal + deliveryFee).toFixed(2));
    const eta = calculateOrderEta({
        order: { status: ORDER_STATUS.PLACED, deliveryLocation },
        restaurant,
        riderLocation: null
    });

    let order;
    try {
        order = await Order.create({
            orderCode: generateOrderCode(),
            customerId,
            restaurantId: restaurant._id,
            items,
            subtotal: Number(subtotal.toFixed(2)),
            deliveryFee,
            total,
            deliveryAddress,
            deliveryLocation,
            notes: req.body.notes || "",
            status: ORDER_STATUS.PLACED,
            paymentStatus: PAYMENT_STATUS.PENDING,
            idempotencyKey: key,
            etaMinutes: eta.etaMinutes,
            estimatedDeliveryAt: eta.estimatedDeliveryAt,
            placedAt: new Date()
        });
    } catch (error) {
        // Handle race condition where two identical requests arrived simultaneously
        if (error?.code === 11000) {
            const racedOrder = await Order.findOne({ customerId, idempotencyKey: key });
            if (racedOrder) {
                const populated = await loadPopulatedOrder(racedOrder._id);
                const formatted = formatOrderResponse(populated);
                return res.status(200).json({
                    ...new ApiResponse(200, formatted, "Existing order returned (idempotent replay)"),
                    id: formatted.id,
                    status: formatted.status,
                    total: formatted.total,
                    idempotentReplay: true
                });
            }
        }
        throw error;
    }

    await createOrderEvent({
        orderId: order._id,
        type: "ORDER_PLACED",
        toStatus: ORDER_STATUS.PLACED,
        actorId: req.user._id,
        actorRole: req.user.role,
        message: `Order placed at ${restaurant.name} for ₹${total}. Awaiting payment.`
    });

    const populated = await loadPopulatedOrder(order._id);
    const formatted = formatOrderResponse(populated);

    emitOrderUpdate(populated);
    emitAdminStatsPing("order_placed");

    return res.status(201).json({
        ...new ApiResponse(201, formatted, "Order created successfully"),
        id: formatted.id,
        status: formatted.status,
        total: formatted.total
    });
});

// GET /api/orders
const listOrders = asyncHandler(async (req, res) => {
    const { status = "", search = "", page = 1, limit = 20 } = req.query;
    const filter = {};

    if (req.user.role === USER_ROLES.CUSTOMER) {
        filter.customerId = req.user._id;
    } else if (req.user.role === USER_ROLES.RESTAURANT) {
        const restaurant = await Restaurant.findOne({ ownerId: req.user._id });
        if (!restaurant) {
            return res.status(200).json(new ApiResponse(200, { orders: [], total: 0 }, "No orders"));
        }
        filter.restaurantId = restaurant._id;
    } else if (req.user.role === USER_ROLES.RIDER) {
        const rider = await Rider.findOne({ userId: req.user._id });
        if (!rider) {
            return res.status(200).json(new ApiResponse(200, { orders: [], total: 0 }, "No orders"));
        }
        filter.assignedRiderId = rider._id;
    }

    if (status && Object.values(ORDER_STATUS).includes(status)) {
        filter.status = status;
    }

    if (search.trim()) {
        filter.$or = [
            { orderCode: { $regex: search.trim(), $options: "i" } },
            { deliveryAddress: { $regex: search.trim(), $options: "i" } }
        ];
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    const [orders, total] = await Promise.all([
        Order.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limitNum)
            .populate("customerId", "fullName email phone")
            .populate("restaurantId", "name address location cuisine")
            .populate("assignedRiderId", "name phone vehicleType vehicleNumber"),
        Order.countDocuments(filter)
    ]);

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                orders: orders.map(formatOrderResponse),
                pagination: {
                    total,
                    page: pageNum,
                    limit: limitNum,
                    totalPages: Math.ceil(total / limitNum)
                }
            },
            "Orders fetched successfully"
        )
    );
});

// GET /api/orders/:id
const getOrderById = asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
        throw new ApiError(400, "Invalid order ID");
    }

    const order = await loadPopulatedOrder(req.params.id);
    if (!order) {
        throw new ApiError(404, "Order not found");
    }

    if (!(await canViewOrder(order, req.user))) {
        throw new ApiError(403, "You do not have permission to view this order");
    }

    const [events, riderLiveLocation] = await Promise.all([
        OrderEvent.find({ orderId: order._id }).sort({ createdAt: 1 }).lean(),
        order.assignedRiderId ? getRiderLiveLocation(order.assignedRiderId._id) : Promise.resolve(null)
    ]);

    const formatted = formatOrderResponse(order);

    return res.status(200).json({
        ...new ApiResponse(
            200,
            {
                ...formatted,
                events,
                riderLocation: riderLiveLocation || order.assignedRiderId?.lastLocation || null
            },
            "Order details fetched successfully"
        ),
        id: formatted.id,
        status: formatted.status,
        total: formatted.total
    });
});

// POST /api/orders/:id/status
const updateOrderStatus = asyncHandler(async (req, res) => {
    const { status: nextStatus, reason = "" } = req.body;

    if (!mongoose.isValidObjectId(req.params.id)) {
        throw new ApiError(400, "Invalid order ID");
    }

    if (!nextStatus || !Object.values(ORDER_STATUS).includes(nextStatus)) {
        throw new ApiError(400, `Invalid status. Allowed values: ${Object.values(ORDER_STATUS).join(", ")}`);
    }

    const order = await loadPopulatedOrder(req.params.id);
    if (!order) {
        throw new ApiError(404, "Order not found");
    }

    const currentStatus = order.status;
    const allowedNext = ALLOWED_ORDER_TRANSITIONS[currentStatus] || [];

    if (!allowedNext.includes(nextStatus)) {
        throw new ApiError(400, `Invalid status transition from ${currentStatus} to ${nextStatus}`);
    }

    // Role authorization per transition
    const role = req.user.role;
    let riderDoc = null;

    if (nextStatus === ORDER_STATUS.ACCEPTED || nextStatus === ORDER_STATUS.READY) {
        if (role !== USER_ROLES.ADMIN) {
            if (role !== USER_ROLES.RESTAURANT || String(order.restaurantId?.ownerId) !== String(req.user._id)) {
                throw new ApiError(403, "Only the restaurant owner or admin can accept or mark order READY");
            }
        }
        // Mandatory rule: Restaurant can accept ONLY after payment succeeded
        if (nextStatus === ORDER_STATUS.ACCEPTED && order.paymentStatus !== PAYMENT_STATUS.SUCCEEDED) {
            throw new ApiError(400, "Order payment must succeed before restaurant acceptance");
        }
    } else if (nextStatus === ORDER_STATUS.PICKED_UP || nextStatus === ORDER_STATUS.DELIVERED) {
        if (role === USER_ROLES.RIDER) {
            riderDoc = await Rider.findOne({ userId: req.user._id });
            if (!riderDoc || String(order.assignedRiderId?._id || order.assignedRiderId) !== String(riderDoc._id)) {
                throw new ApiError(403, "Only the assigned rider can mark order PICKED_UP or DELIVERED");
            }
        } else if (role !== USER_ROLES.ADMIN) {
            throw new ApiError(403, "Only the assigned rider or admin can update delivery status");
        } else if (order.assignedRiderId) {
            riderDoc = await Rider.findById(order.assignedRiderId._id || order.assignedRiderId);
        }
    } else if (nextStatus === ORDER_STATUS.CANCELLED) {
        const isOwnerCustomer =
            role === USER_ROLES.CUSTOMER &&
            String(order.customerId?._id || order.customerId) === String(req.user._id);
        const isOwnerRestaurant =
            role === USER_ROLES.RESTAURANT &&
            String(order.restaurantId?.ownerId) === String(req.user._id);

        if (!isOwnerCustomer && !isOwnerRestaurant && role !== USER_ROLES.ADMIN) {
            throw new ApiError(403, "You are not allowed to cancel this order");
        }

        if (isOwnerCustomer && ![ORDER_STATUS.PLACED, ORDER_STATUS.ACCEPTED].includes(currentStatus)) {
            throw new ApiError(400, "Customers can only cancel orders before they are READY");
        }
    }

    const now = new Date();
    const updateSet = { status: nextStatus };

    if (nextStatus === ORDER_STATUS.ACCEPTED) updateSet.acceptedAt = now;
    if (nextStatus === ORDER_STATUS.READY) updateSet.readyAt = now;
    if (nextStatus === ORDER_STATUS.PICKED_UP) updateSet.pickedUpAt = now;
    if (nextStatus === ORDER_STATUS.DELIVERED) {
        updateSet.deliveredAt = now;
        updateSet.etaMinutes = 0;
        updateSet.estimatedDeliveryAt = now;
    }
    if (nextStatus === ORDER_STATUS.CANCELLED) {
        updateSet.cancelledAt = now;
        updateSet.cancelReason = reason || "Cancelled";
        updateSet.activeOfferId = null;
    }

    // Atomic conditional update so concurrent status calls cannot double-transition
    const updatedOrder = await Order.findOneAndUpdate(
        { _id: order._id, status: currentStatus },
        { $set: updateSet },
        { new: true }
    );

    if (!updatedOrder) {
        throw new ApiError(409, "Order status was modified concurrently. Please retry.");
    }

    // Release rider capacity safely when delivered or cancelled after assignment
    if (
        (nextStatus === ORDER_STATUS.DELIVERED || nextStatus === ORDER_STATUS.CANCELLED) &&
        updatedOrder.assignedRiderId
    ) {
        const incObj = { activeOrderCount: -1 };
        if (nextStatus === ORDER_STATUS.DELIVERED) {
            incObj.totalDeliveries = 1;
        }
        await Rider.updateOne(
            { _id: updatedOrder.assignedRiderId, activeOrderCount: { $gt: 0 } },
            { $inc: incObj }
        );
    }

    // Cancel any open pending offers if the order was cancelled
    if (nextStatus === ORDER_STATUS.CANCELLED) {
        await RiderOffer.updateMany(
            { orderId: updatedOrder._id, status: OFFER_STATUS.PENDING },
            { $set: { status: OFFER_STATUS.CANCELLED, respondedAt: now } }
        );
    }

    await createOrderEvent({
        orderId: updatedOrder._id,
        type: `ORDER_${nextStatus}`,
        fromStatus: currentStatus,
        toStatus: nextStatus,
        actorId: req.user._id,
        actorRole: req.user.role,
        message:
            nextStatus === ORDER_STATUS.READY
                ? "Food is READY! Async BullMQ dispatch job queued to find nearest rider."
                : nextStatus === ORDER_STATUS.CANCELLED
                  ? `Order cancelled (${updateSet.cancelReason}).`
                  : `Order status changed from ${currentStatus} to ${nextStatus}.`
    });

    // Critical requirement: keep dispatch processing OUTSIDE the HTTP handler via BullMQ
    if (nextStatus === ORDER_STATUS.READY && !updatedOrder.assignedRiderId) {
        await enqueueDispatchJob(updatedOrder._id, 1, 0);
    }

    const populated = await loadPopulatedOrder(updatedOrder._id);
    const formatted = formatOrderResponse(populated);

    emitOrderUpdate(populated);
    emitAdminStatsPing(`order_${nextStatus.toLowerCase()}`);

    return res.status(200).json({
        ...new ApiResponse(200, formatted, `Order status updated to ${nextStatus}`),
        id: formatted.id,
        status: formatted.status,
        total: formatted.total
    });
});

// GET /api/orders/:id/track (Server-Sent Events real-time stream)
const trackOrderStream = asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
        throw new ApiError(400, "Invalid order ID");
    }

    const order = await loadPopulatedOrder(req.params.id);
    if (!order) {
        throw new ApiError(404, "Order not found");
    }

    if (!(await canViewOrder(order, req.user))) {
        throw new ApiError(403, "You do not have permission to track this order");
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const riderLive = order.assignedRiderId
        ? await getRiderLiveLocation(order.assignedRiderId._id)
        : null;

    const eta = calculateOrderEta({
        order,
        restaurant: order.restaurantId,
        riderLocation: riderLive || order.assignedRiderId?.lastLocation || null
    });

    const snapshot = {
        order: formatOrderResponse(order),
        riderLocation: riderLive || (order.assignedRiderId?.lastLocation ? {
            lat: order.assignedRiderId.lastLocation.lat,
            lng: order.assignedRiderId.lastLocation.lng,
            isLive: false
        } : null),
        etaMinutes: eta.etaMinutes,
        estimatedDeliveryAt: eta.estimatedDeliveryAt,
        channel: "SSE",
        socketRoom: `order:${String(order._id)}`
    };

    res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);

    const unsubscribe = addSseSubscriber(order._id, res);

    // Heartbeat keeps proxy/browser SSE connections alive
    const heartbeat = setInterval(() => {
        try {
            res.write(`: heartbeat ${Date.now()}\n\n`);
        } catch {
            clearInterval(heartbeat);
            unsubscribe();
        }
    }, 15000);

    req.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
    });
});

export {
    createOrder,
    listOrders,
    getOrderById,
    updateOrderStatus,
    trackOrderStream
};
