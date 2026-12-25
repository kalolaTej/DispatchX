import mongoose, { Schema } from "mongoose";
import { ORDER_STATUS, PAYMENT_STATUS } from "../constant.js";

const orderItemSchema = new Schema(
    {
        menuItemId: {
            type: Schema.Types.ObjectId,
            ref: "MenuItem"
        },
        name: {
            type: String,
            required: true
        },
        price: {
            type: Number,
            required: true,
            min: 0
        },
        quantity: {
            type: Number,
            required: true,
            min: 1
        }
    },
    { _id: false }
);

const orderSchema = new Schema(
    {
        orderCode: {
            type: String,
            required: true,
            unique: true,
            index: true
        },
        customerId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true
        },
        restaurantId: {
            type: Schema.Types.ObjectId,
            ref: "Restaurant",
            required: true,
            index: true
        },
        items: {
            type: [orderItemSchema],
            required: true,
            validate: [(val) => Array.isArray(val) && val.length > 0, "Order must have at least one item"]
        },
        subtotal: {
            type: Number,
            required: true,
            min: 0
        },
        deliveryFee: {
            type: Number,
            default: 40,
            min: 0
        },
        total: {
            type: Number,
            required: true,
            min: 0
        },
        deliveryAddress: {
            type: String,
            required: true,
            trim: true
        },
        deliveryLocation: {
            lat: { type: Number, required: true },
            lng: { type: Number, required: true }
        },
        notes: {
            type: String,
            default: ""
        },
        status: {
            type: String,
            enum: Object.values(ORDER_STATUS),
            default: ORDER_STATUS.PLACED,
            index: true
        },
        // Keep paymentStatus strictly separate from order status
        paymentStatus: {
            type: String,
            enum: Object.values(PAYMENT_STATUS),
            default: PAYMENT_STATUS.PENDING,
            index: true
        },
        assignedRiderId: {
            type: Schema.Types.ObjectId,
            ref: "Rider",
            default: null,
            index: true
        },
        activeOfferId: {
            type: Schema.Types.ObjectId,
            ref: "RiderOffer",
            default: null
        },
        idempotencyKey: {
            type: String,
            default: undefined,
            trim: true
        },
        etaMinutes: {
            type: Number,
            default: null
        },
        estimatedDeliveryAt: {
            type: Date,
            default: null
        },
        placedAt: {
            type: Date,
            default: Date.now
        },
        paidAt: { type: Date, default: null },
        acceptedAt: { type: Date, default: null },
        readyAt: { type: Date, default: null },
        assignedAt: { type: Date, default: null },
        pickedUpAt: { type: Date, default: null },
        deliveredAt: { type: Date, default: null },
        cancelledAt: { type: Date, default: null },
        cancelReason: { type: String, default: "" },
        dispatchAttempts: {
            type: Number,
            default: 0
        },
        batchId: {
            type: String,
            default: null,
            index: true
        },
        batchSequence: {
            type: Number,
            default: 1
        },
        surgeMultiplier: {
            type: Number,
            default: 1
        },
        rejectedRiderIds: [
            {
                type: Schema.Types.ObjectId,
                ref: "Rider"
            }
        ]
    },
    {
        timestamps: true
    }
);

// Prevent duplicate orders when the same customer retries with the same Idempotency-Key
orderSchema.index(
    { customerId: 1, idempotencyKey: 1 },
    {
        unique: true,
        partialFilterExpression: {
            idempotencyKey: { $type: "string" }
        }
    }
);

orderSchema.index({ status: 1, assignedRiderId: 1 });
orderSchema.index({ restaurantId: 1, createdAt: -1 });
orderSchema.index({ customerId: 1, createdAt: -1 });

export const Order = mongoose.model("Order", orderSchema);
