import mongoose, { Schema } from "mongoose";

const menuItemSchema = new Schema(
    {
        restaurantId: {
            type: Schema.Types.ObjectId,
            ref: "Restaurant",
            required: true,
            index: true
        },
        name: {
            type: String,
            required: true,
            trim: true
        },
        description: {
            type: String,
            default: "",
            trim: true
        },
        category: {
            type: String,
            default: "Mains",
            trim: true
        },
        price: {
            type: Number,
            required: true,
            min: 0
        },
        image: {
            type: String,
            default: ""
        },
        isVeg: {
            type: Boolean,
            default: true
        },
        isAvailable: {
            type: Boolean,
            default: true,
            index: true
        }
    },
    {
        timestamps: true
    }
);

export const MenuItem = mongoose.model("MenuItem", menuItemSchema);
