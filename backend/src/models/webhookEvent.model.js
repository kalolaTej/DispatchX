import mongoose, { Schema } from "mongoose";

const webhookEventSchema = new Schema(
    {
        eventId: {
            type: String,
            required: true,
            unique: true,
            index: true
        },
        eventType: {
            type: String,
            required: true
        },
        orderId: {
            type: Schema.Types.ObjectId,
            ref: "Order",
            default: null,
            index: true
        },
        signatureVerified: {
            type: Boolean,
            default: false
        },
        payload: {
            type: Schema.Types.Mixed,
            default: {}
        },
        processedAt: {
            type: Date,
            default: Date.now
        }
    },
    {
        timestamps: true
    }
);

export const WebhookEvent = mongoose.model("WebhookEvent", webhookEventSchema);
