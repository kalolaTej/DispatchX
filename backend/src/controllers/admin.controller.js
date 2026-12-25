import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { User } from "../models/user.model.js";
import { Restaurant } from "../models/restaurant.model.js";
import { MenuItem } from "../models/menuItem.model.js";
import { Order } from "../models/order.model.js";
import { Rider } from "../models/rider.model.js";
import { RiderOffer } from "../models/riderOffer.model.js";
import { Payment } from "../models/payment.model.js";
import {
    ORDER_STATUS,
    OFFER_STATUS,
    PAYMENT_STATUS,
    USER_ROLES,
    REDIS_KEYS,
    DELAYED_ORDER_MINUTES
} from "../constant.js";
import { formatOrderResponse } from "../utils/orderHelper.js";
import { markRiderOfflineInRedis } from "../utils/riderLocation.js";
import { getRedisClient } from "../db/redis.js";
import { emitAdminStatsPing } from "../utils/socket.js";
import { calculateCitySurge } from "../utils/surge.js";

const getAdminStats = asyncHandler(async (req, res) => {
    const delayedThreshold = new Date(Date.now() - DELAYED_ORDER_MINUTES * 60 * 1000);

    const [
        totalOrders,
        totalCustomers,
        totalRestaurants,
        totalRiders,
        activeDeliveries,
        onlineRiders,
        availableRiders,
        pendingAssignments,
        delayedOrders,
        revenueAgg,
        statusCounts,
        batchedOrders,
        surge
    ] = await Promise.all([
        Order.countDocuments(),
        User.countDocuments({ role: "CUSTOMER" }),
        Restaurant.countDocuments(),
        Rider.countDocuments(),
        Order.countDocuments({ status: { $in: [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP] } }),
        Rider.countDocuments({ isOnline: true }),
        Rider.countDocuments({
            isOnline: true,
            $expr: { $lt: ["$activeOrderCount", "$maxCapacity"] }
        }),
        Order.countDocuments({ status: ORDER_STATUS.READY, assignedRiderId: null }),
        Order.countDocuments({
            status: { $in: [ORDER_STATUS.PLACED, ORDER_STATUS.ACCEPTED, ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP] },
            createdAt: { $lt: delayedThreshold }
        }),
        Payment.aggregate([
            { $match: { status: PAYMENT_STATUS.SUCCEEDED } },
            { $group: { _id: null, totalRevenue: { $sum: "$amount" }, count: { $sum: 1 } } }
        ]),
        Order.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
        Order.countDocuments({ batchId: { $ne: null } }),
        calculateCitySurge()
    ]);

    const statusBreakdown = {};
    for (const s of Object.values(ORDER_STATUS)) {
        statusBreakdown[s] = 0;
    }
    for (const row of statusCounts) {
        statusBreakdown[row._id] = row.count;
    }

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                totalOrders,
                totalCustomers,
                totalRestaurants,
                totalRiders,
                activeDeliveries,
                onlineRiders,
                availableRiders,
                offlineRiders: Math.max(0, totalRiders - onlineRiders),
                pendingAssignments,
                delayedOrders,
                batchedOrders,
                surge,
                totalRevenue: Number((revenueAgg[0]?.totalRevenue || 0).toFixed(2)),
                paidOrders: revenueAgg[0]?.count || 0,
                statusBreakdown
            },
            "Admin stats fetched successfully"
        )
    );
});

const getDispatchAnalytics = asyncHandler(async (req, res) => {
    const [
        offerStatusRows,
        assignedOrders,
        deliveredOrders,
        recentOrders
    ] = await Promise.all([
        RiderOffer.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
        Order.find({ readyAt: { $ne: null }, assignedAt: { $ne: null } })
            .select("readyAt assignedAt dispatchAttempts")
            .lean(),
        Order.find({ placedAt: { $ne: null }, deliveredAt: { $ne: null } })
            .select("placedAt deliveredAt")
            .lean(),
        Order.find()
            .sort({ createdAt: -1 })
            .limit(100)
            .select("createdAt status total")
            .lean()
    ]);

    const offerBreakdown = {};
    for (const s of Object.values(OFFER_STATUS)) offerBreakdown[s] = 0;
    let totalOffers = 0;
    for (const row of offerStatusRows) {
        offerBreakdown[row._id] = row.count;
        totalOffers += row.count;
    }

    const avgDispatchSeconds =
        assignedOrders.length > 0
            ? Number(
                  (
                      assignedOrders.reduce(
                          (sum, o) => sum + (new Date(o.assignedAt) - new Date(o.readyAt)) / 1000,
                          0
                      ) / assignedOrders.length
                  ).toFixed(2)
              )
            : 0;

    const avgDeliveryMinutes =
        deliveredOrders.length > 0
            ? Number(
                  (
                      deliveredOrders.reduce(
                          (sum, o) => sum + (new Date(o.deliveredAt) - new Date(o.placedAt)) / 60000,
                          0
                      ) / deliveredOrders.length
                  ).toFixed(1)
              )
            : 0;

    const acceptanceRate =
        totalOffers > 0
            ? Number(((offerBreakdown.ACCEPTED / totalOffers) * 100).toFixed(1))
            : 0;

    // Group recent orders by hour for simple chart series
    const hourlyMap = new Map();
    for (const o of recentOrders) {
        const d = new Date(o.createdAt);
        const label = `${String(d.getHours()).padStart(2, "0")}:00`;
        const prev = hourlyMap.get(label) || { hour: label, orders: 0, revenue: 0 };
        prev.orders += 1;
        prev.revenue += Number(o.total || 0);
        hourlyMap.set(label, prev);
    }

    const ordersByHour = Array.from(hourlyMap.values()).sort((a, b) => a.hour.localeCompare(b.hour));

    // Check correctness invariants directly from live DB
    const capacityViolations = await Rider.countDocuments({
        $expr: { $gt: ["$activeOrderCount", "$maxCapacity"] }
    });
    const doubleAssignedGroups = await RiderOffer.aggregate([
        { $match: { status: OFFER_STATUS.ACCEPTED } },
        { $group: { _id: "$orderId", count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } }
    ]);

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                avgDispatchSeconds,
                avgDeliveryMinutes,
                totalOffers,
                acceptanceRate,
                offerBreakdown,
                ordersByHour,
                invariants: {
                    doubleAssignments: doubleAssignedGroups.length,
                    capacityViolations
                }
            },
            "Dispatch analytics fetched successfully"
        )
    );
});

const getDelayedOrders = asyncHandler(async (req, res) => {
    const delayedThreshold = new Date(Date.now() - DELAYED_ORDER_MINUTES * 60 * 1000);
    const orders = await Order.find({
        status: { $in: [ORDER_STATUS.PLACED, ORDER_STATUS.ACCEPTED, ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP] },
        createdAt: { $lt: delayedThreshold }
    })
        .sort({ createdAt: 1 })
        .populate("customerId", "fullName email")
        .populate("restaurantId", "name address")
        .populate("assignedRiderId", "name phone");

    return res
        .status(200)
        .json(new ApiResponse(200, orders.map(formatOrderResponse), "Delayed orders fetched"));
});

const getPendingAssignments = asyncHandler(async (req, res) => {
    const orders = await Order.find({
        status: ORDER_STATUS.READY,
        assignedRiderId: null
    })
        .sort({ readyAt: 1 })
        .populate("customerId", "fullName")
        .populate("restaurantId", "name address");

    return res
        .status(200)
        .json(new ApiResponse(200, orders.map(formatOrderResponse), "Pending assignments fetched"));
});

const listUsers = asyncHandler(async (req, res) => {
    const { role = "", search = "" } = req.query;
    const filter = {};

    if (role) filter.role = role;
    if (search.trim()) {
        filter.$or = [
            { fullName: { $regex: search.trim(), $options: "i" } },
            { email: { $regex: search.trim(), $options: "i" } },
            { username: { $regex: search.trim(), $options: "i" } }
        ];
    }

    const users = await User.find(filter)
        .select("-password -refreshToken")
        .sort({ createdAt: -1 })
        .limit(200);

    return res.status(200).json(new ApiResponse(200, users, "Users fetched successfully"));
});

const updateUserStatus = asyncHandler(async (req, res) => {
    const { isActive } = req.body;
    if (typeof isActive !== "boolean") {
        throw new ApiError(400, "isActive boolean is required");
    }

    const user = await User.findByIdAndUpdate(
        req.params.id,
        { $set: { isActive } },
        { new: true }
    ).select("-password -refreshToken");

    if (!user) {
        throw new ApiError(404, "User not found");
    }

    return res.status(200).json(new ApiResponse(200, user, "User status updated"));
});

const deleteUser = asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
        throw new ApiError(400, "Invalid user ID");
    }

    if (String(req.user._id) === String(id)) {
        throw new ApiError(400, "You cannot delete your own logged-in admin account");
    }

    const user = await User.findById(id);
    if (!user) {
        throw new ApiError(404, "User not found");
    }

    const cleanup = {
        deletedRider: false,
        deletedRestaurants: 0,
        deletedMenuItems: 0,
        deletedPendingOffers: 0,
        unassignedOrders: 0
    };

    // Clean up Rider profile, Redis GEO entry, open offers, and active order assignment
    if (user.role === USER_ROLES.RIDER) {
        const rider = await Rider.findOne({ userId: user._id });
        if (rider) {
            await markRiderOfflineInRedis(rider._id).catch(() => {});
            await getRedisClient()
                .del(`${REDIS_KEYS.RIDER_META_PREFIX}${String(rider._id)}`)
                .catch(() => {});

            const offerRes = await RiderOffer.deleteMany({
                riderId: rider._id,
                status: OFFER_STATUS.PENDING
            });
            cleanup.deletedPendingOffers = offerRes.deletedCount || 0;

            const orderRes = await Order.updateMany(
                {
                    assignedRiderId: rider._id,
                    status: { $in: [ORDER_STATUS.READY, ORDER_STATUS.PICKED_UP] }
                },
                { $set: { assignedRiderId: null, activeOfferId: null } }
            );
            cleanup.unassignedOrders = orderRes.modifiedCount || 0;

            await Rider.findByIdAndDelete(rider._id);
            cleanup.deletedRider = true;
        }
    }

    // Clean up Restaurant profiles and their MenuItems
    if (user.role === USER_ROLES.RESTAURANT) {
        const restaurants = await Restaurant.find({ ownerId: user._id }).select("_id");
        const restIds = restaurants.map((r) => r._id);

        if (restIds.length > 0) {
            const menuRes = await MenuItem.deleteMany({ restaurantId: { $in: restIds } });
            cleanup.deletedMenuItems = menuRes.deletedCount || 0;

            const restRes = await Restaurant.deleteMany({ _id: { $in: restIds } });
            cleanup.deletedRestaurants = restRes.deletedCount || 0;
        }
    }

    await User.findByIdAndDelete(user._id);
    emitAdminStatsPing("user_deleted");

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                deletedUserId: String(user._id),
                email: user.email,
                role: user.role,
                cleanup
            },
            "Account permanently deleted from MongoDB"
        )
    );
});

export {
    getAdminStats,
    getDispatchAnalytics,
    getDelayedOrders,
    getPendingAssignments,
    listUsers,
    updateUserStatus,
    deleteUser
};
