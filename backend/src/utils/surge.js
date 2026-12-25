import { Order } from "../models/order.model.js";
import { Rider } from "../models/rider.model.js";
import { ORDER_STATUS } from "../constant.js";

// Simple city-wide surge calculation based on unassigned READY orders vs available riders
export const calculateCitySurge = async () => {
    const [pendingReadyOrders, availableRiders] = await Promise.all([
        Order.countDocuments({ status: ORDER_STATUS.READY, assignedRiderId: null }),
        Rider.countDocuments({
            isActive: true,
            isOnline: true,
            $expr: { $lt: ["$activeOrderCount", "$maxCapacity"] }
        })
    ]);

    const demandRatio =
        availableRiders > 0
            ? Number((pendingReadyOrders / availableRiders).toFixed(2))
            : pendingReadyOrders > 0
              ? 3.0
              : 0;

    let surgeMultiplier = 1.0;
    let surgeLevel = "NORMAL";

    if (demandRatio >= 2.0) {
        surgeMultiplier = 1.6;
        surgeLevel = "HIGH";
    } else if (demandRatio >= 1.5) {
        surgeMultiplier = 1.35;
        surgeLevel = "MEDIUM";
    } else if (demandRatio >= 1.0) {
        surgeMultiplier = 1.15;
        surgeLevel = "LOW";
    }

    const isSurge = surgeMultiplier > 1.0;
    // During surge, widen Redis GEO search radii so riders slightly further away can help clear the spike
    const searchRadiiKm = isSurge ? [8, 15, 25, 45] : [5, 10, 20, 40];

    return {
        isSurge,
        surgeLevel,
        surgeMultiplier,
        demandRatio,
        pendingReadyOrders,
        availableRiders,
        searchRadiiKm
    };
};
