import mongoose, { Schema } from "mongoose";

const riderSchema = new Schema(
    {
        userId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
            unique: true,
            index: true
        },
        name: {
            type: String,
            required: true,
            trim: true
        },
        phone: {
            type: String,
            default: ""
        },
        vehicleType: {
            type: String,
            enum: ["BIKE", "SCOOTER", "BICYCLE", "EV_SCOOTER"],
            default: "BIKE"
        },
        vehicleNumber: {
            type: String,
            default: ""
        },
        isOnline: {
            type: Boolean,
            default: false,
            index: true
        },
        maxCapacity: {
            type: Number,
            default: 2,
            min: 1,
            max: 10
        },
        activeOrderCount: {
            type: Number,
            default: 0,
            min: 0
        },
        // Fallback / last persisted location (live pings stay in Redis GEO)
        lastLocation: {
            lat: { type: Number, default: 23.0225 },
            lng: { type: Number, default: 72.5714 }
        },
        lastLocationAt: {
            type: Date,
            default: null
        },
        totalDeliveries: {
            type: Number,
            default: 0
        },
        isActive: {
            type: Boolean,
            default: true
        }
    },
    {
        timestamps: true
    }
);

riderSchema.index({ isOnline: 1, activeOrderCount: 1 });

export const Rider = mongoose.model("Rider", riderSchema);
