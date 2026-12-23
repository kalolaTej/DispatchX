export const DB_NAME = process.env.DB_NAME || "dispatchx";

export const USER_ROLES = {
    CUSTOMER: "CUSTOMER",
    RESTAURANT: "RESTAURANT",
    RIDER: "RIDER",
    ADMIN: "ADMIN"
};

export const ORDER_STATUS = {
    PLACED: "PLACED",
    ACCEPTED: "ACCEPTED",
    READY: "READY",
    PICKED_UP: "PICKED_UP",
    DELIVERED: "DELIVERED",
    CANCELLED: "CANCELLED"
};

export const PAYMENT_STATUS = {
    PENDING: "PENDING",
    SUCCEEDED: "SUCCEEDED",
    FAILED: "FAILED",
    REFUNDED: "REFUNDED"
};

export const OFFER_STATUS = {
    PENDING: "PENDING",
    ACCEPTED: "ACCEPTED",
    REJECTED: "REJECTED",
    EXPIRED: "EXPIRED",
    CANCELLED: "CANCELLED"
};

// Allowed order lifecycle transitions
// Mandatory path: PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED
export const ALLOWED_ORDER_TRANSITIONS = {
    [ORDER_STATUS.PLACED]: [ORDER_STATUS.ACCEPTED, ORDER_STATUS.CANCELLED],
    [ORDER_STATUS.ACCEPTED]: [ORDER_STATUS.READY, ORDER_STATUS.CANCELLED],
    [ORDER_STATUS.READY]: [ORDER_STATUS.PICKED_UP, ORDER_STATUS.CANCELLED],
    [ORDER_STATUS.PICKED_UP]: [ORDER_STATUS.DELIVERED],
    [ORDER_STATUS.DELIVERED]: [],
    [ORDER_STATUS.CANCELLED]: []
};

export const REDIS_KEYS = {
    RIDER_GEO: "tomato:riders:geo",
    RIDER_META_PREFIX: "tomato:rider:meta:",
    RIDER_ONLINE_SET: "tomato:riders:online"
};

export const QUEUE_NAMES = {
    DISPATCH: "dispatchx-order-dispatch"
};

export const OFFER_TTL_SECONDS = Number(process.env.OFFER_TTL_SECONDS || 30);
export const RIDER_STALE_SECONDS = Number(process.env.RIDER_STALE_SECONDS || 60);
export const DISPATCH_MAX_ATTEMPTS = Number(process.env.DISPATCH_MAX_ATTEMPTS || 12);
export const DELIVERY_FEE = 40;
export const DELAYED_ORDER_MINUTES = 40;

export const DEFAULT_CITY_CENTER = {
    lat: 23.0225,
    lng: 72.5714
};
