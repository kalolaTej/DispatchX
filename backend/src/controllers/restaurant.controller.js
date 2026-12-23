import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { Restaurant } from "../models/restaurant.model.js";
import { MenuItem } from "../models/menuItem.model.js";
import { USER_ROLES, DEFAULT_CITY_CENTER } from "../constant.js";

const getRestaurants = asyncHandler(async (req, res) => {
    const { search = "", cuisine = "", openOnly = "" } = req.query;
    const filter = {};

    if (search.trim()) {
        filter.$or = [
            { name: { $regex: search.trim(), $options: "i" } },
            { cuisine: { $regex: search.trim(), $options: "i" } },
            { address: { $regex: search.trim(), $options: "i" } }
        ];
    }

    if (cuisine.trim()) {
        filter.cuisine = { $regex: cuisine.trim(), $options: "i" };
    }

    if (openOnly === "true") {
        filter.isOpen = true;
    }

    const restaurants = await Restaurant.find(filter).sort({ rating: -1, createdAt: -1 });
    return res
        .status(200)
        .json(new ApiResponse(200, restaurants, "Restaurants fetched successfully"));
});

const getRestaurantById = asyncHandler(async (req, res) => {
    const restaurant = await Restaurant.findById(req.params.id);
    if (!restaurant) {
        throw new ApiError(404, "Restaurant not found");
    }

    const menuItems = await MenuItem.find({ restaurantId: restaurant._id }).sort({
        category: 1,
        name: 1
    });

    return res.status(200).json(
        new ApiResponse(200, { restaurant, menuItems }, "Restaurant details fetched successfully")
    );
});

const getMyRestaurant = asyncHandler(async (req, res) => {
    const restaurant = await Restaurant.findOne({ ownerId: req.user._id });
    if (!restaurant) {
        throw new ApiError(404, "No restaurant profile linked to this account");
    }
    const menuItems = await MenuItem.find({ restaurantId: restaurant._id }).sort({ category: 1 });
    return res
        .status(200)
        .json(new ApiResponse(200, { restaurant, menuItems }, "Restaurant profile fetched"));
});

const createRestaurant = asyncHandler(async (req, res) => {
    const { name, cuisine, description, address, location, phone, image, prepTimeMinutes } = req.body;

    if (!name || !address) {
        throw new ApiError(400, "Restaurant name and address are required");
    }

    const restaurant = await Restaurant.create({
        ownerId: req.body.ownerId && req.user.role === USER_ROLES.ADMIN ? req.body.ownerId : req.user._id,
        name: name.trim(),
        cuisine: cuisine || "Indian & Fast Food",
        description: description || "",
        address: address.trim(),
        location: {
            lat: Number(location?.lat ?? DEFAULT_CITY_CENTER.lat),
            lng: Number(location?.lng ?? DEFAULT_CITY_CENTER.lng)
        },
        phone: phone || "",
        image: image || "",
        prepTimeMinutes: Number(prepTimeMinutes || 15)
    });

    return res
        .status(201)
        .json(new ApiResponse(201, restaurant, "Restaurant created successfully"));
});

const updateRestaurant = asyncHandler(async (req, res) => {
    const restaurant = await Restaurant.findById(req.params.id);
    if (!restaurant) {
        throw new ApiError(404, "Restaurant not found");
    }

    if (
        req.user.role !== USER_ROLES.ADMIN &&
        String(restaurant.ownerId) !== String(req.user._id)
    ) {
        throw new ApiError(403, "Not allowed to update this restaurant");
    }

    const fields = ["name", "cuisine", "description", "address", "phone", "image", "isOpen", "prepTimeMinutes"];
    for (const field of fields) {
        if (req.body[field] !== undefined) {
            restaurant[field] = req.body[field];
        }
    }
    if (req.body.location?.lat !== undefined && req.body.location?.lng !== undefined) {
        restaurant.location = {
            lat: Number(req.body.location.lat),
            lng: Number(req.body.location.lng)
        };
    }

    await restaurant.save();
    return res
        .status(200)
        .json(new ApiResponse(200, restaurant, "Restaurant updated successfully"));
});

const getMenuItems = asyncHandler(async (req, res) => {
    const menuItems = await MenuItem.find({ restaurantId: req.params.id }).sort({
        category: 1,
        name: 1
    });

    return res
        .status(200)
        .json(new ApiResponse(200, menuItems, "Menu items fetched successfully"));
});

const createMenuItem = asyncHandler(async (req, res) => {
    const restaurant = await Restaurant.findById(req.params.id);
    if (!restaurant) {
        throw new ApiError(404, "Restaurant not found");
    }

    if (
        req.user.role !== USER_ROLES.ADMIN &&
        String(restaurant.ownerId) !== String(req.user._id)
    ) {
        throw new ApiError(403, "Not allowed to add items to this restaurant");
    }

    const { name, description, category, price, image, isVeg, isAvailable } = req.body;
    if (!name || price === undefined || Number(price) < 0) {
        throw new ApiError(400, "Valid menu item name and price are required");
    }

    const item = await MenuItem.create({
        restaurantId: restaurant._id,
        name: name.trim(),
        description: description || "",
        category: category || "Mains",
        price: Number(price),
        image: image || "",
        isVeg: isVeg !== undefined ? Boolean(isVeg) : true,
        isAvailable: isAvailable !== undefined ? Boolean(isAvailable) : true
    });

    return res
        .status(201)
        .json(new ApiResponse(201, item, "Menu item created successfully"));
});

const updateMenuItem = asyncHandler(async (req, res) => {
    const item = await MenuItem.findById(req.params.itemId);
    if (!item) {
        throw new ApiError(404, "Menu item not found");
    }

    const restaurant = await Restaurant.findById(item.restaurantId);
    if (
        req.user.role !== USER_ROLES.ADMIN &&
        String(restaurant?.ownerId) !== String(req.user._id)
    ) {
        throw new ApiError(403, "Not allowed to edit this menu item");
    }

    const fields = ["name", "description", "category", "price", "image", "isVeg", "isAvailable"];
    for (const field of fields) {
        if (req.body[field] !== undefined) {
            item[field] = req.body[field];
        }
    }

    await item.save();
    return res
        .status(200)
        .json(new ApiResponse(200, item, "Menu item updated successfully"));
});

const deleteMenuItem = asyncHandler(async (req, res) => {
    const item = await MenuItem.findById(req.params.itemId);
    if (!item) {
        throw new ApiError(404, "Menu item not found");
    }

    const restaurant = await Restaurant.findById(item.restaurantId);
    if (
        req.user.role !== USER_ROLES.ADMIN &&
        String(restaurant?.ownerId) !== String(req.user._id)
    ) {
        throw new ApiError(403, "Not allowed to delete this menu item");
    }

    await MenuItem.findByIdAndDelete(item._id);
    return res
        .status(200)
        .json(new ApiResponse(200, {}, "Menu item deleted successfully"));
});

export {
    getRestaurants,
    getRestaurantById,
    getMyRestaurant,
    createRestaurant,
    updateRestaurant,
    getMenuItems,
    createMenuItem,
    updateMenuItem,
    deleteMenuItem
};
