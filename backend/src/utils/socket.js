import { Server } from "socket.io";

let io = null;

// In-memory SSE subscribers mapped by orderId string
const sseSubscribers = new Map();

export const initSocket = (httpServer) => {
    const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
        .split(",")
        .map((o) => o.trim().replace(/\/$/, ""))
        .filter(Boolean);

    io = new Server(httpServer, {
        cors: {
            origin: allowedOrigins.includes("*") ? true : allowedOrigins,
            credentials: true
        }
    });

    io.on("connection", (socket) => {
        // Clients join rooms for the order, rider, restaurant, or admin feeds
        socket.on("join:order", (orderId) => {
            if (orderId) socket.join(`order:${orderId}`);
        });

        socket.on("leave:order", (orderId) => {
            if (orderId) socket.leave(`order:${orderId}`);
        });

        socket.on("join:rider", (riderId) => {
            if (riderId) socket.join(`rider:${riderId}`);
        });

        socket.on("join:restaurant", (restaurantId) => {
            if (restaurantId) socket.join(`restaurant:${restaurantId}`);
        });

        socket.on("join:customer", (customerId) => {
            if (customerId) socket.join(`customer:${customerId}`);
        });

        socket.on("join:admin", () => {
            socket.join("admin:dashboard");
        });

        socket.on("disconnect", () => {});
    });

    return io;
};

export const getIO = () => io;

export const addSseSubscriber = (orderId, res) => {
    const key = String(orderId);
    if (!sseSubscribers.has(key)) {
        sseSubscribers.set(key, new Set());
    }
    sseSubscribers.get(key).add(res);

    return () => {
        const set = sseSubscribers.get(key);
        if (!set) return;
        set.delete(res);
        if (set.size === 0) {
            sseSubscribers.delete(key);
        }
    };
};

export const sendSseEvent = (orderId, eventName, payload) => {
    const set = sseSubscribers.get(String(orderId));
    if (!set || set.size === 0) return;

    const chunk = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of set) {
        try {
            res.write(chunk);
        } catch {
            set.delete(res);
        }
    }
};

export const emitOrderUpdate = (order, extra = {}) => {
    if (!order) return;
    const orderId = String(order._id || order.id);
    const payload = {
        orderId,
        id: orderId,
        orderCode: order.orderCode,
        status: order.status,
        paymentStatus: order.paymentStatus,
        assignedRiderId: order.assignedRiderId ? String(order.assignedRiderId._id || order.assignedRiderId) : null,
        etaMinutes: order.etaMinutes ?? null,
        estimatedDeliveryAt: order.estimatedDeliveryAt || null,
        updatedAt: new Date().toISOString(),
        ...extra
    };

    if (io) {
        io.to(`order:${orderId}`).emit("order:updated", payload);
        if (order.customerId) {
            io.to(`customer:${String(order.customerId._id || order.customerId)}`).emit("order:updated", payload);
        }
        if (order.restaurantId) {
            io.to(`restaurant:${String(order.restaurantId._id || order.restaurantId)}`).emit("order:updated", payload);
        }
        if (payload.assignedRiderId) {
            io.to(`rider:${payload.assignedRiderId}`).emit("order:updated", payload);
        }
        io.to("admin:dashboard").emit("admin:order_updated", payload);
    }

    sendSseEvent(orderId, "order_update", payload);
};

export const emitRiderLocationUpdate = ({ riderId, lat, lng, orderIds = [], etas = {} }) => {
    const rId = String(riderId);
    const basePayload = {
        riderId: rId,
        lat: Number(lat),
        lng: Number(lng),
        updatedAt: new Date().toISOString()
    };

    if (io) {
        io.to("admin:dashboard").emit("rider:location", basePayload);
    }

    for (const orderId of orderIds) {
        const oid = String(orderId);
        const eta = etas[oid] || {};
        const orderPayload = {
            ...basePayload,
            orderId: oid,
            etaMinutes: eta.etaMinutes ?? null,
            estimatedDeliveryAt: eta.estimatedDeliveryAt || null,
            distanceKm: eta.distanceKm ?? null
        };

        if (io) {
            io.to(`order:${oid}`).emit("rider:location", orderPayload);
        }
        sendSseEvent(oid, "location", orderPayload);
    }
};

export const emitOfferToRider = (riderId, offerPayload) => {
    if (!io) return;
    io.to(`rider:${String(riderId)}`).emit("offer:new", offerPayload);
    io.to("admin:dashboard").emit("admin:offer_created", offerPayload);
};

export const emitOfferUpdate = (riderId, offerPayload) => {
    if (!io) return;
    io.to(`rider:${String(riderId)}`).emit("offer:updated", offerPayload);
    io.to("admin:dashboard").emit("admin:offer_updated", offerPayload);
};

export const emitAdminStatsPing = (reason = "update") => {
    if (!io) return;
    io.to("admin:dashboard").emit("admin:stats_changed", {
        reason,
        timestamp: new Date().toISOString()
    });
};
