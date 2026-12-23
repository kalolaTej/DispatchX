// Simple Haversine distance in kilometers
export const calculateDistanceKm = (from, to) => {
    if (!from || !to) return 0;
    const lat1 = Number(from.lat);
    const lng1 = Number(from.lng);
    const lat2 = Number(to.lat);
    const lng2 = Number(to.lng);

    if ([lat1, lng1, lat2, lng2].some((v) => Number.isNaN(v))) {
        return 0;
    }

    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) *
            Math.cos((lat2 * Math.PI) / 180) *
            Math.sin(dLng / 2) *
            Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Number((R * c).toFixed(2));
};

// City scooter average speed ~24 km/h with a 1.35x road factor
export const calculateOrderEta = ({ order, restaurant, riderLocation }) => {
    const avgSpeedKmPerMin = 24 / 60; // 0.4 km/min
    const roadFactor = 1.35;
    let totalMinutes = 25;

    if (order.status === "DELIVERED") {
        return { etaMinutes: 0, distanceKm: 0, estimatedDeliveryAt: order.deliveredAt || new Date() };
    }

    const restaurantLoc = restaurant?.location;
    const customerLoc = order.deliveryLocation;
    let distanceKm = 0;

    if (order.status === "PICKED_UP" && riderLocation && customerLoc) {
        distanceKm = calculateDistanceKm(riderLocation, customerLoc);
        totalMinutes = Math.max(2, Math.ceil((distanceKm * roadFactor) / avgSpeedKmPerMin));
    } else if (riderLocation && restaurantLoc && customerLoc) {
        const toPickup = calculateDistanceKm(riderLocation, restaurantLoc);
        const toDrop = calculateDistanceKm(restaurantLoc, customerLoc);
        distanceKm = Number((toPickup + toDrop).toFixed(2));
        const prepBuffer = order.status === "READY" ? 2 : Math.max(3, restaurant?.prepTimeMinutes || 12);
        totalMinutes = Math.max(4, Math.ceil((distanceKm * roadFactor) / avgSpeedKmPerMin + prepBuffer));
    } else if (restaurantLoc && customerLoc) {
        distanceKm = calculateDistanceKm(restaurantLoc, customerLoc);
        const prepBuffer = order.status === "READY" ? 5 : restaurant?.prepTimeMinutes || 15;
        totalMinutes = Math.max(8, Math.ceil((distanceKm * roadFactor) / avgSpeedKmPerMin + prepBuffer));
    }

    const estimatedDeliveryAt = new Date(Date.now() + totalMinutes * 60 * 1000);
    return { etaMinutes: totalMinutes, distanceKm, estimatedDeliveryAt };
};
