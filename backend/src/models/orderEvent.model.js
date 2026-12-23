import mongoose, { Schema } from "mongoose";

const orderEventSchema = new Schema(
    {
        orderId: {
            type: Schema.Types.ObjectId,
            ref: "Order",
            required: true,
            index: true
        },
        type: {
            type: String,
            required: true,
            index: true
        },
        fromStatus: {
            type: String,
            default: null
        },
        toStatus: {
            type: String,
            default: null
        },
        actorId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        actorRole: {
            type: String,
            default: "SYSTEM"
        },
        message: {
            type: String,
            required: true
        },
        metadata: {
            type: Schema.Types.Mixed,
            default: {}
        }
    },
    {
        timestamps: true
    }
);

orderEventSchema.index({ orderId: 1, createdAt: 1 });

export const OrderEvent = mongoose.model("OrderEvent", orderEventSchema);
