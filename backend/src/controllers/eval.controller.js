import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { User } from "../models/user.model.js";
import { Restaurant } from "../models/restaurant.model.js";
import { MenuItem } from "../models/menuItem.model.js";
import { Rider } from "../models/rider.model.js";
import { USER_ROLES, DEFAULT_CITY_CENTER } from "../constant.js";
import { updateRiderGeoLocation } from "../utils/riderLocation.js";

// Small deterministic-ish offset around a city coordinate
const randomOffset = (maxDelta = 0.015) => (Math.random() - 0.5) * 2 * maxDelta;

// POST /api/eval/actors (ENABLED ONLY when ENABLE_EVAL_ENDPOINTS=true)
const createEvalActors = asyncHandler(async (req, res) => {
    if (process.env.ENABLE_EVAL_ENDPOINTS !== "true") {
        throw new ApiError(403, "Evaluation endpoints are disabled");
    }

    const riderCount = Math.min(200, Math.max(0, Number(req.body.riders ?? 0)));
    const restaurantCount = Math.min(50, Math.max(0, Number(req.body.restaurants ?? 0)));
    const customerCount = Math.min(100, Math.max(0, Number(req.body.customers ?? 0)));
    const riderCapacity = Math.max(1, Number(req.body.rider_capacity ?? 2));
    const center = {
        lat: Number(req.body.near?.lat ?? DEFAULT_CITY_CENTER.lat),
        lng: Number(req.body.near?.lng ?? DEFAULT_CITY_CENTER.lng)
    };

    const tag = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const defaultPassword = "EvalPassword123!";

    const riders = [];
    for (let i = 0; i < riderCount; i++) {
        const lat = Number((center.lat + randomOffset(0.012)).toFixed(6));
        const lng = Number((center.lng + randomOffset(0.012)).toFixed(6));

        const user = await User.create({
            username: `eval_rider_${tag}_${i}`,
            email: `eval_rider_${tag}_${i}@tomato.test`,
            fullName: `Eval Rider ${i + 1}`,
            role: USER_ROLES.RIDER,
            phone: `999000${String(i).padStart(4, "0")}`,
            password: defaultPassword,
            location: { lat, lng }
        });

        const rider = await Rider.create({
            userId: user._id,
            name: user.fullName,
            phone: user.phone,
            vehicleType: "BIKE",
            vehicleNumber: `GJ01-EV-${1000 + i}`,
            isOnline: true,
            maxCapacity: riderCapacity,
            activeOrderCount: 0,
            lastLocation: { lat, lng },
            lastLocationAt: new Date()
        });

        // Immediately index in Redis GEO so dispatch can find them
        await updateRiderGeoLocation(rider._id, lat, lng);

        const token = user.generateAccessToken();
        riders.push({
            id: String(rider._id),
            riderId: String(rider._id),
            userId: String(user._id),
            name: rider.name,
            email: user.email,
            token,
            capacity: rider.maxCapacity,
            maxCapacity: rider.maxCapacity,
            location: { lat, lng }
        });
    }

    const restaurants = [];
    for (let i = 0; i < restaurantCount; i++) {
        const lat = Number((center.lat + randomOffset(0.01)).toFixed(6));
        const lng = Number((center.lng + randomOffset(0.01)).toFixed(6));

        const owner = await User.create({
            username: `eval_rest_${tag}_${i}`,
            email: `eval_rest_${tag}_${i}@tomato.test`,
            fullName: `Eval Restaurant Owner ${i + 1}`,
            role: USER_ROLES.RESTAURANT,
            phone: `888000${String(i).padStart(4, "0")}`,
            password: defaultPassword,
            location: { lat, lng }
        });

        const restaurant = await Restaurant.create({
            ownerId: owner._id,
            name: `Tomato Kitchen #${i + 1} (${tag.slice(-4)})`,
            cuisine: "Indian & Fast Food",
            address: `Block ${i + 1}, Central Zone, Ahmedabad`,
            location: { lat, lng },
            phone: owner.phone,
            isOpen: true,
            prepTimeMinutes: 12
        });

        const menuItems = await MenuItem.insertMany([
            {
                restaurantId: restaurant._id,
                name: "Paneer Butter Masala Bowl",
                category: "Mains",
                price: 240,
                isVeg: true
            },
            {
                restaurantId: restaurant._id,
                name: "Crispy Masala Dosa",
                category: "South Indian",
                price: 160,
                isVeg: true
            }
        ]);

        const token = owner.generateAccessToken();
        restaurants.push({
            id: String(restaurant._id),
            restaurantId: String(restaurant._id),
            ownerId: String(owner._id),
            name: restaurant.name,
            email: owner.email,
            token,
            location: { lat, lng },
            menuItems: menuItems.map((m) => ({
                id: String(m._id),
                name: m.name,
                price: m.price
            }))
        });
    }

    const customers = [];
    for (let i = 0; i < customerCount; i++) {
        const lat = Number((center.lat + randomOffset(0.015)).toFixed(6));
        const lng = Number((center.lng + randomOffset(0.015)).toFixed(6));

        const user = await User.create({
            username: `eval_cust_${tag}_${i}`,
            email: `eval_cust_${tag}_${i}@tomato.test`,
            fullName: `Eval Customer ${i + 1}`,
            role: USER_ROLES.CUSTOMER,
            phone: `777000${String(i).padStart(4, "0")}`,
            address: `Apt ${i + 1}, Navrangpura, Ahmedabad`,
            password: defaultPassword,
            location: { lat, lng }
        });

        const token = user.generateAccessToken();
        customers.push({
            id: String(user._id),
            customerId: String(user._id),
            name: user.fullName,
            email: user.email,
            token,
            location: { lat, lng }
        });
    }

    return res.status(201).json({
        success: true,
        statusCode: 201,
        message: "Evaluation actors created successfully",
        riders,
        restaurants,
        customers
    });
});

export { createEvalActors };
