import mongoose, { Schema } from "mongoose";

const restaurantSchema = new Schema(
    {
        ownerId: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true
        },
        name: {
            type: String,
            required: true,
            trim: true,
            index: true
        },
        cuisine: {
            type: String,
            default: "Indian & Fast Food",
            trim: true
        },
        description: {
            type: String,
            default: "",
            trim: true
        },
        address: {
            type: String,
            required: true,
            trim: true
        },
        location: {
            lat: { type: Number, required: true },
            lng: { type: Number, required: true }
        },
        phone: {
            type: String,
            default: ""
        },
        image: {
            type: String,
            default: ""
        },
        isOpen: {
            type: Boolean,
            default: true,
            index: true
        },
        prepTimeMinutes: {
            type: Number,
            default: 15
        },
        rating: {
            type: Number,
            default: 4.3,
            min: 0,
            max: 5
        }
    },
    {
        timestamps: true
    }
);

export const Restaurant = mongoose.model("Restaurant", restaurantSchema);
