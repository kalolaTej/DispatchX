import { Order } from "../models/order.model.js";
import { OrderEvent } from "../models/orderEvent.model.js";
import { Restaurant } from "../models/restaurant.model.js";
import { Rider } from "../models/rider.model.js";
import { getRiderLiveLocation } from "./riderLocation.js";
import { calculateOrderEta } from "./eta.js";
import { DELAYED_ORDER_MINUTES } from "../constant.js";

// --- Real backend tools used by BOTH LLM function calling and deterministic fallback ---

const getAccessibleOrder = async ({ orderId, user }) => {
    let order = null;

    if (orderId) {
        order = await Order.findById(orderId)
            .populate("restaurantId", "name address location cuisine")
            .populate("assignedRiderId", "name phone vehicleType vehicleNumber lastLocation lastLocationAt")
            .catch(() => null);

        if (!order) {
            order = await Order.findOne({ orderCode: String(orderId).trim() })
                .populate("restaurantId", "name address location cuisine")
                .populate("assignedRiderId", "name phone vehicleType vehicleNumber lastLocation lastLocationAt");
        }
    } else if (user) {
        // Pick user's most recent active order (or latest order)
        const query = user.role === "ADMIN" ? {} : { customerId: user._id };
        order = await Order.findOne({
            ...query,
            status: { $in: ["PLACED", "ACCEPTED", "READY", "PICKED_UP"] }
        })
            .sort({ createdAt: -1 })
            .populate("restaurantId", "name address location cuisine")
            .populate("assignedRiderId", "name phone vehicleType vehicleNumber lastLocation lastLocationAt");

        if (!order) {
            order = await Order.findOne(query)
                .sort({ createdAt: -1 })
                .populate("restaurantId", "name address location cuisine")
                .populate("assignedRiderId", "name phone vehicleType vehicleNumber lastLocation lastLocationAt");
        }
    }

    if (!order) return null;

    // Authorization check when user is present
    if (
        user &&
        user.role === "CUSTOMER" &&
        String(order.customerId) !== String(user._id)
    ) {
        return { forbidden: true };
    }

    return order;
};

const toolGetOrderDetails = async ({ orderId, user }) => {
    const order = await getAccessibleOrder({ orderId, user });
    if (!order) return { found: false, message: "No matching order found." };
    if (order.forbidden) return { found: false, message: "You do not have access to this order." };

    const ageMinutes = Math.round((Date.now() - new Date(order.createdAt).getTime()) / 60000);
    const isDelayed =
        !["DELIVERED", "CANCELLED"].includes(order.status) && ageMinutes > DELAYED_ORDER_MINUTES;

    return {
        found: true,
        orderId: String(order._id),
        orderCode: order.orderCode,
        status: order.status,
        paymentStatus: order.paymentStatus,
        restaurantName: order.restaurantId?.name || "Restaurant",
        items: order.items.map((i) => `${i.quantity}x ${i.name}`),
        total: order.total,
        deliveryAddress: order.deliveryAddress,
        placedMinutesAgo: ageMinutes,
        isDelayed,
        assignedRiderName: order.assignedRiderId?.name || null,
        etaMinutes: order.etaMinutes
    };
};

const toolGetRiderLocation = async ({ orderId, user }) => {
    const order = await getAccessibleOrder({ orderId, user });
    if (!order || order.forbidden) return { found: false, message: "Order not found or inaccessible." };
    if (!order.assignedRiderId) {
        return {
            found: false,
            message:
                order.status === "READY"
                    ? "Order is ready and DispatchX is currently assigning the nearest available rider."
                    : `No rider assigned yet because order status is ${order.status}.`
        };
    }

    const riderId = order.assignedRiderId._id;
    const live = await getRiderLiveLocation(riderId);

    return {
        found: true,
        riderName: order.assignedRiderId.name,
        vehicleType: order.assignedRiderId.vehicleType,
        vehicleNumber: order.assignedRiderId.vehicleNumber,
        phone: order.assignedRiderId.phone,
        location: live ? { lat: live.lat, lng: live.lng } : order.assignedRiderId.lastLocation,
        source: live ? "REDIS_LIVE" : "LAST_KNOWN",
        lastUpdatedSecondsAgo: live ? live.ageSeconds : null,
        isLive: Boolean(live?.isFresh)
    };
};

const toolGetOrderETA = async ({ orderId, user }) => {
    const order = await getAccessibleOrder({ orderId, user });
    if (!order || order.forbidden) return { found: false, message: "Order not found or inaccessible." };

    const riderId = order.assignedRiderId?._id;
    const live = riderId ? await getRiderLiveLocation(riderId) : null;
    const restaurant = order.restaurantId;

    const eta = calculateOrderEta({
        order,
        restaurant,
        riderLocation: live || order.assignedRiderId?.lastLocation || null
    });

    return {
        found: true,
        status: order.status,
        etaMinutes: eta.etaMinutes,
        distanceKm: eta.distanceKm,
        estimatedDeliveryAt: eta.estimatedDeliveryAt
    };
};

const toolGetOrderTimeline = async ({ orderId, user }) => {
    const order = await getAccessibleOrder({ orderId, user });
    if (!order || order.forbidden) return { found: false, message: "Order not found or inaccessible." };

    const events = await OrderEvent.find({ orderId: order._id })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean();

    return {
        found: true,
        events: events.map((e) => ({
            type: e.type,
            message: e.message,
            at: e.createdAt
        }))
    };
};

const executeTool = async (name, args, user) => {
    if (name === "get_order_details") return await toolGetOrderDetails({ ...args, user });
    if (name === "get_rider_location") return await toolGetRiderLocation({ ...args, user });
    if (name === "get_order_eta") return await toolGetOrderETA({ ...args, user });
    if (name === "get_order_timeline") return await toolGetOrderTimeline({ ...args, user });
    return { error: `Unknown tool: ${name}` };
};

const TOOL_DEFINITIONS = [
    {
        type: "function",
        function: {
            name: "get_order_details",
            description: "Fetch real Tomato order status, payment status, items, restaurant, and delay flag.",
            parameters: {
                type: "object",
                properties: { orderId: { type: "string", description: "Order Mongo ID or orderCode" } }
            }
        }
    },
    {
        type: "function",
        function: {
            name: "get_rider_location",
            description: "Fetch the assigned rider's real-time GPS coordinates and freshness from Redis GEO.",
            parameters: {
                type: "object",
                properties: { orderId: { type: "string", description: "Order Mongo ID or orderCode" } }
            }
        }
    },
    {
        type: "function",
        function: {
            name: "get_order_eta",
            description: "Calculate the live estimated delivery time (ETA) in minutes and distance in km.",
            parameters: {
                type: "object",
                properties: { orderId: { type: "string", description: "Order Mongo ID or orderCode" } }
            }
        }
    },
    {
        type: "function",
        function: {
            name: "get_order_timeline",
            description: "Get recent dispatch and status events explaining delays or rider reassignment.",
            parameters: {
                type: "object",
                properties: { orderId: { type: "string", description: "Order Mongo ID or orderCode" } }
            }
        }
    }
];

// Classify delay reasons deterministically for ops from live DB + Redis data
const classifyOrderDelay = ({ details, timeline }) => {
    if (!details?.found) {
        return {
            category: "UNKNOWN",
            severity: "NONE",
            isDelayed: false,
            reason: details?.message || "Order not found or inaccessible.",
            evidence: {}
        };
    }

    const events = timeline?.events || [];
    const retryEvents = events.filter((e) => e.type === "DISPATCH_RETRY" || e.type === "DISPATCH_EXHAUSTED");
    const offerFailEvents = events.filter((e) => e.type === "OFFER_EXPIRED" || e.type === "OFFER_REJECTED");
    const evidence = {
        status: details.status,
        paymentStatus: details.paymentStatus,
        placedMinutesAgo: details.placedMinutesAgo,
        retryEventsCount: retryEvents.length,
        offerFailEventsCount: offerFailEvents.length
    };

    if (details.status === "DELIVERED") {
        return { category: "DELIVERED", severity: "NONE", isDelayed: false, reason: "Order delivered.", evidence };
    }
    if (details.status === "CANCELLED") {
        return { category: "CANCELLED", severity: "NONE", isDelayed: false, reason: "Order cancelled.", evidence };
    }
    if (details.status === "PLACED" && details.paymentStatus !== "SUCCEEDED") {
        return {
            category: "PAYMENT_PENDING",
            severity: details.placedMinutesAgo > 5 ? "MEDIUM" : "LOW",
            isDelayed: details.placedMinutesAgo > 10,
            reason: "Awaiting verified payment before restaurant can accept.",
            evidence
        };
    }
    if (details.status === "PLACED") {
        return {
            category: details.placedMinutesAgo > 5 ? "RESTAURANT_ACCEPT_DELAY" : "ON_TRACK",
            severity: details.placedMinutesAgo > 10 ? "HIGH" : details.placedMinutesAgo > 5 ? "MEDIUM" : "NONE",
            isDelayed: details.placedMinutesAgo > 5,
            reason:
                details.placedMinutesAgo > 5
                    ? "Order is paid but restaurant has not accepted within 5 minutes."
                    : "Order is paid and awaiting restaurant acceptance.",
            evidence
        };
    }
    if (details.status === "ACCEPTED") {
        return {
            category: details.placedMinutesAgo > 25 ? "RESTAURANT_PREP_DELAY" : "ON_TRACK",
            severity: details.placedMinutesAgo > 35 ? "HIGH" : details.placedMinutesAgo > 25 ? "MEDIUM" : "NONE",
            isDelayed: details.placedMinutesAgo > 25,
            reason:
                details.placedMinutesAgo > 25
                    ? "Food preparation is taking longer than expected."
                    : "Restaurant is preparing the order.",
            evidence
        };
    }
    if (details.status === "READY" && !details.assignedRiderName) {
        if (offerFailEvents.length > 0) {
            return {
                category: "OFFER_TIMEOUT_OR_REJECTION",
                severity: "HIGH",
                isDelayed: true,
                reason: "Food is ready, but previous rider offers expired or were rejected.",
                evidence
            };
        }
        if (retryEvents.length > 0) {
            return {
                category: "NO_RIDER_AVAILABLE",
                severity: "HIGH",
                isDelayed: true,
                reason: "Food is ready, but no eligible nearby rider was available during dispatch.",
                evidence
            };
        }
        return {
            category: "DISPATCH_IN_PROGRESS",
            severity: "LOW",
            isDelayed: false,
            reason: "Food is ready and DispatchX is offering the order to the nearest eligible rider.",
            evidence
        };
    }
    if (details.isDelayed) {
        return {
            category: "TRANSIT_DELAY",
            severity: "HIGH",
            isDelayed: true,
            reason: `Order has been active for ${details.placedMinutesAgo} minutes (above ${DELAYED_ORDER_MINUTES}m SLA).`,
            evidence
        };
    }
    return {
        category: "ON_TRACK",
        severity: "NONE",
        isDelayed: false,
        reason: "Order is progressing normally.",
        evidence
    };
};

// Build an honest, factual answer directly from live tool outputs
const buildDeterministicAnswer = ({ question, details, riderLoc, eta, timeline }) => {
    if (!details?.found) {
        return details?.message || "I could not find that order in Tomato right now. Please share your order ID so I can check it for you.";
    }

    const q = String(question || "").toLowerCase();
    const parts = [];

    parts.push(
        `Order ${details.orderCode} from ${details.restaurantName} is currently **${details.status}** (Payment: ${details.paymentStatus}).`
    );

    if (q.includes("where") && q.includes("rider")) {
        if (riderLoc?.found && riderLoc.location) {
            parts.push(
                `Your rider **${riderLoc.riderName}** (${riderLoc.vehicleType}) was last seen at (${riderLoc.location.lat.toFixed(
                    4
                )}, ${riderLoc.location.lng.toFixed(4)})${
                    riderLoc.isLive
                        ? ` — live update ${riderLoc.lastUpdatedSecondsAgo}s ago.`
                        : " (last known position)."
                }`
            );
        } else {
            parts.push(riderLoc?.message || "No rider is assigned yet.");
        }
    } else if (q.includes("why") || q.includes("late") || q.includes("delay")) {
        const retryEvents = (timeline?.events || []).filter((e) =>
            ["DISPATCH_RETRY", "OFFER_EXPIRED", "OFFER_REJECTED"].includes(e.type)
        );
        if (details.status === "PLACED" && details.paymentStatus !== "SUCCEEDED") {
            parts.push("The restaurant is waiting for payment confirmation before accepting your order.");
        } else if (details.status === "PLACED") {
            parts.push("The order is paid and waiting for the restaurant to accept it.");
        } else if (details.status === "ACCEPTED") {
            parts.push("The restaurant is currently preparing your food.");
        } else if (details.status === "READY" && !details.assignedRiderName) {
            parts.push(
                retryEvents.length > 0
                    ? `Your food is ready, and DispatchX has retried rider assignment (${retryEvents[0].message}).`
                    : "Your food is ready and DispatchX is offering it to the nearest available rider."
            );
        } else if (details.isDelayed) {
            parts.push(
                `Your order has been active for ${details.placedMinutesAgo} minutes (beyond the ${DELAYED_ORDER_MINUTES}-minute target).`
            );
        } else {
            parts.push("Your order is progressing normally without any recorded delay.");
        }
    } else if (q.includes("when") || q.includes("eta") || q.includes("arrive") || q.includes("time")) {
        if (details.status === "DELIVERED") {
            parts.push("Your order has already been delivered!");
        } else if (details.status === "CANCELLED") {
            parts.push("This order was cancelled.");
        } else if (eta?.found) {
            parts.push(
                `Estimated delivery time is **~${eta.etaMinutes} minutes** (${eta.distanceKm} km remaining).`
            );
        }
    } else {
        // General "where is my order?" summary
        if (riderLoc?.found && riderLoc.location) {
            parts.push(
                `Rider **${riderLoc.riderName}** is assigned and last updated at (${riderLoc.location.lat.toFixed(
                    4
                )}, ${riderLoc.location.lng.toFixed(4)}).`
            );
        } else if (riderLoc?.message) {
            parts.push(riderLoc.message);
        }
        if (eta?.found && !["DELIVERED", "CANCELLED"].includes(details.status)) {
            parts.push(`Estimated arrival: **~${eta.etaMinutes} minutes**.`);
        }
    }

    return parts.join(" ");
};

export const askSupportAssistant = async ({ question, orderId, user }) => {
    const toolsUsed = [];
    const toolResults = {};

    // Always support LLM tool calling if LLM_API_KEY is configured
    const apiKey = process.env.LLM_API_KEY;
    const baseUrl = (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
    const model = process.env.LLM_MODEL || "gpt-4o-mini";

    if (apiKey) {
        try {
            const messages = [
                {
                    role: "system",
                    content:
                        "You are DispatchX AI support for Tomato food delivery. Always call the provided tools to read real order, rider location, ETA, and timeline data. Never guess or invent order status, coordinates, or ETAs. Keep responses concise, helpful, and reply in the same language the user writes in (English, Hindi, Gujarati, Hinglish, Gujlish, etc.). Avoid markdown asterisks like **."
                },
                {
                    role: "user",
                    content: orderId ? `Order ID: ${orderId}\nQuestion: ${question}` : question
                }
            ];

            const maxSteps = 6;
            for (let step = 0; step < maxSteps; step++) {
                const isLastStep = step === maxSteps - 1;
                const resp = await fetch(`${baseUrl}/chat/completions`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${apiKey}`
                    },
                    body: JSON.stringify({
                        model,
                        messages,
                        tools: TOOL_DEFINITIONS,
                        tool_choice: isLastStep ? "none" : "auto",
                        parallel_tool_calls: true,
                        temperature: 0.1
                    })
                });

                if (!resp.ok) {
                    const errBody = await resp.text().catch(() => "");
                    throw new Error(`LLM API returned ${resp.status}: ${errBody.slice(0, 200)}`);
                }

                const data = await resp.json();
                const assistantMsg = data.choices?.[0]?.message;
                if (!assistantMsg) break;

                // Push only standard OpenAI message fields (strip provider-specific fields like reasoning)
                messages.push({
                    role: "assistant",
                    content: assistantMsg.content ?? null,
                    ...(assistantMsg.tool_calls?.length ? { tool_calls: assistantMsg.tool_calls } : {})
                });

                if (assistantMsg.tool_calls && assistantMsg.tool_calls.length > 0) {
                    for (const call of assistantMsg.tool_calls) {
                        const fnName = call.function?.name;
                        const fnArgs = JSON.parse(call.function?.arguments || "{}");
                        if (!fnArgs.orderId && orderId) fnArgs.orderId = orderId;

                        const result = await executeTool(fnName, fnArgs, user);
                        if (!toolsUsed.includes(fnName)) toolsUsed.push(fnName);
                        toolResults[fnName] = result;

                        messages.push({
                            role: "tool",
                            tool_call_id: call.id,
                            content: JSON.stringify(result)
                        });
                    }
                } else {
                    const details =
                        toolResults.get_order_details || (await toolGetOrderDetails({ orderId, user }));
                    const timeline =
                        toolResults.get_order_timeline || (await toolGetOrderTimeline({ orderId, user }));
                    const delayClassification = classifyOrderDelay({ details, timeline });

                    return {
                        answer: assistantMsg.content,
                        mode: "llm",
                        toolsUsed,
                        delayClassification,
                        data: toolResults
                    };
                }
            }
        } catch (err) {
            console.error("LLM support fallback triggered:", err.message);
        }
    }

    // Deterministic live-tool fallback (guarantees zero hallucination even without an API key)
    const [details, riderLoc, eta, timeline] = await Promise.all([
        toolGetOrderDetails({ orderId, user }),
        toolGetRiderLocation({ orderId, user }),
        toolGetOrderETA({ orderId, user }),
        toolGetOrderTimeline({ orderId, user })
    ]);

    for (const name of ["get_order_details", "get_rider_location", "get_order_eta", "get_order_timeline"]) {
        if (!toolsUsed.includes(name)) toolsUsed.push(name);
    }
    const delayClassification = classifyOrderDelay({ details, timeline });
    const answer = buildDeterministicAnswer({ question, details, riderLoc, eta, timeline }).replaceAll("**", "");

    return {
        answer,
        mode: "tool_fallback",
        toolsUsed,
        delayClassification,
        data: {
            order: details,
            riderLocation: riderLoc,
            eta,
            timeline: timeline?.events || []
        }
    };
};
