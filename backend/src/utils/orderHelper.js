import { Order } from "../models/order.model.js";
import { OrderEvent } from "../models/orderEvent.model.js";
import { Restaurant } from "../models/restaurant.model.js";
import { Rider } from "../models/rider.model.js";
import { RiderOffer } from "../models/riderOffer.model.js";
import {
    ORDER_STATUS,
    OFFER_STATUS,
    OFFER_TTL_SECONDS,
    DISPATCH_MAX_ATTEMPTS
} from "../constant.js";

export const createOrderEvent = async ({
    orderId,
    type,
    fromStatus = null,
    toStatus = null,
    actorId = null,
    actorRole = "SYSTEM",
    message,
    metadata = {}
}) => {
    return await OrderEvent.create({
        orderId,
        type,
        fromStatus,
        toStatus,
        actorId,
        actorRole,
        message,
        metadata
    });
};

export const formatOrderResponse = (order) => {
    const raw = order.toObject ? order.toObject() : order;
    return {
        id: String(raw._id),
        _id: String(raw._id),
        orderCode: raw.orderCode,
        customerId: raw.customerId?._id ? String(raw.customerId._id) : String(raw.customerId),
        customer: raw.customerId?._id
            ? {
                  id: String(raw.customerId._id),
                  fullName: raw.customerId.fullName,
                  email: raw.customerId.email,
                  phone: raw.customerId.phone
              }
            : undefined,
        restaurantId: raw.restaurantId?._id ? String(raw.restaurantId._id) : String(raw.restaurantId),
        restaurant: raw.restaurantId?._id
            ? {
                  id: String(raw.restaurantId._id),
                  name: raw.restaurantId.name,
                  address: raw.restaurantId.address,
                  location: raw.restaurantId.location,
                  cuisine: raw.restaurantId.cuisine
              }
            : undefined,
        assignedRiderId: raw.assignedRiderId?._id
            ? String(raw.assignedRiderId._id)
            : raw.assignedRiderId
              ? String(raw.assignedRiderId)
              : null,
        assignedRider: raw.assignedRiderId?._id
            ? {
                  id: String(raw.assignedRiderId._id),
                  name: raw.assignedRiderId.name,
                  phone: raw.assignedRiderId.phone,
                  vehicleType: raw.assignedRiderId.vehicleType,
                  vehicleNumber: raw.assignedRiderId.vehicleNumber
              }
            : null,
        items: raw.items,
        subtotal: raw.subtotal,
        deliveryFee: raw.deliveryFee,
        total: raw.total,
        deliveryAddress: raw.deliveryAddress,
        deliveryLocation: raw.deliveryLocation,
        notes: raw.notes,
        status: raw.status,
        paymentStatus: raw.paymentStatus,
        activeOfferId: raw.activeOfferId ? String(raw.activeOfferId) : null,
        etaMinutes: raw.etaMinutes ?? null,
        estimatedDeliveryAt: raw.estimatedDeliveryAt || null,
        placedAt: raw.placedAt,
        paidAt: raw.paidAt,
        acceptedAt: raw.acceptedAt,
        readyAt: raw.readyAt,
        assignedAt: raw.assignedAt,
        pickedUpAt: raw.pickedUpAt,
        deliveredAt: raw.deliveredAt,
        cancelledAt: raw.cancelledAt,
        cancelReason: raw.cancelReason,
        dispatchAttempts: raw.dispatchAttempts,
        batchId: raw.batchId || null,
        batchSequence: raw.batchSequence || 1,
        surgeMultiplier: raw.surgeMultiplier || 1,
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt
    };
};

export const generateOrderCode = () => {
    const num = Math.floor(100000 + Math.random() * 900000);
    const suffix = Date.now().toString(36).slice(-3).toUpperCase();
    return `TM-${num}-${suffix}`;
};
