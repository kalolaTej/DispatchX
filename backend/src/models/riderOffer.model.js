import mongoose, { Schema } from "mongoose";
import { OFFER_STATUS } from "../constant.js";

const riderOfferSchema = new Schema(
    {
        orderId: {
            type: Schema.Types.ObjectId,
            ref: "Order",
            required: true,
            index: true
        },
        riderId: {
            type: Schema.Types.ObjectId,
            ref: "Rider",
            required: true,
            index: true
        },
        distanceKm: {
            type: Number,
            default: 0
        },
        status: {
            type: String,
            enum: Object.values(OFFER_STATUS),
            default: OFFER_STATUS.PENDING,
            index: true
        },
        expiresAt: {
            type: Date,
            required: true,
            index: true
        },
        respondedAt: {
            type: Date,
            default: null
        },
        attempt: {
            type: Number,
            default: 1
        },
        isBatched: {
            type: Boolean,
            default: false
        },
        batchedWithOrderId: {
            type: Schema.Types.ObjectId,
            ref: "Order",
            default: null
        },
        surgeMultiplier: {
            type: Number,
            default: 1
        },
        estimatedBonusPayout: {
            type: Number,
            default: 0
        }
    },
    {
        timestamps: true
    }
);

// DB-level safety net: one order can have AT MOST ONE PENDING offer at a time
riderOfferSchema.index(
    { orderId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: OFFER_STATUS.PENDING },
        name: "unique_pending_offer_per_order"
    }
);

// DB-level safety net: one order can be ACCEPTED AT MOST ONCE ever
riderOfferSchema.index(
    { orderId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: OFFER_STATUS.ACCEPTED },
        name: "unique_accepted_offer_per_order"
    }
);

riderOfferSchema.index({ riderId: 1, status: 1, expiresAt: 1 });

export const RiderOffer = mongoose.model("RiderOffer", riderOfferSchema);
