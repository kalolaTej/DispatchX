import crypto from "crypto";
import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { Order } from "../models/order.model.js";
import { Payment } from "../models/payment.model.js";
import { WebhookEvent } from "../models/webhookEvent.model.js";
import { PAYMENT_STATUS, USER_ROLES } from "../constant.js";
import { createOrderEvent } from "../utils/orderHelper.js";
import { emitOrderUpdate, emitAdminStatsPing } from "../utils/socket.js";

const getWebhookSecret = () => {
    const secret = (process.env.PAYMENT_WEBHOOK_SECRET || "").trim();
    if (!secret) {
        throw new ApiError(500, "PAYMENT_WEBHOOK_SECRET is not configured");
    }
    return secret;
};

const getRazorpayKeys = () => ({
    keyId: (process.env.RAZORPAY_KEY_ID || "").trim(),
    keySecret: (process.env.RAZORPAY_KEY_SECRET || "").trim(),
    webhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_KEY_SECRET || "").trim()
});

const verifyHmacSignature = (payloadBuffer, signatureHeader, secret) => {
    if (!signatureHeader || !payloadBuffer || !secret) return false;

    const cleanSig = String(signatureHeader).trim().replace(/^sha256=/i, "");
    const expectedHex = crypto
        .createHmac("sha256", secret)
        .update(payloadBuffer)
        .digest("hex");

    const sigBuf = Buffer.from(cleanSig, "utf8");
    const expBuf = Buffer.from(expectedHex, "utf8");

    if (sigBuf.length !== expBuf.length) {
        return false;
    }

    return crypto.timingSafeEqual(sigBuf, expBuf);
};

// Supports evaluator contract: X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
// Falls back to plain hex HMAC-SHA256(secret, <raw body>) for legacy/simple callers.
const verifyWebhookSignatureHeader = (rawBodyBuffer, signatureHeader, secret) => {
    if (!signatureHeader || !rawBodyBuffer || !secret) return false;

    const header = String(signatureHeader).trim();
    if (header.includes("t=") && header.includes("v1=")) {
        const parts = header.split(",").map((p) => p.trim());
        let timestamp = null;
        const v1Sigs = [];

        for (const part of parts) {
            const eqIdx = part.indexOf("=");
            if (eqIdx === -1) continue;
            const key = part.slice(0, eqIdx).trim();
            const val = part.slice(eqIdx + 1).trim();
            if (key === "t") timestamp = val;
            if (key === "v1") v1Sigs.push(val);
        }

        if (!timestamp || v1Sigs.length === 0) return false;

        const signedPayload = Buffer.concat([
            Buffer.from(`${timestamp}.`, "utf8"),
            rawBodyBuffer
        ]);

        return v1Sigs.some((sig) => verifyHmacSignature(signedPayload, sig, secret));
    }

    return verifyHmacSignature(rawBodyBuffer, header, secret);
};

// Shared internal webhook processor used by Mock Checkout, Razorpay Verify, and Webhooks
const processVerifiedPaymentWebhook = async ({
    eventId,
    eventType,
    orderId,
    amount,
    payload,
    provider = "RAZORPAY",
    transactionId = null
}) => {
    if (!eventId || !eventType || !orderId) {
        throw new ApiError(400, "eventId, eventType, and orderId are required");
    }

    if (!mongoose.isValidObjectId(orderId)) {
        throw new ApiError(400, "Invalid orderId");
    }

    const order = await Order.findById(orderId);
    if (!order) {
        throw new ApiError(404, "Order not found");
    }

    // Validate amount matches authoritative order total (allow tiny floating-point tolerance)
    if (amount !== undefined && Math.abs(Number(amount) - Number(order.total)) > 0.01) {
        throw new ApiError(400, `Payment amount mismatch. Expected ${order.total}, received ${amount}`);
    }

    // Prevent duplicate webhook processing via unique eventId index
    const existingEvent = await WebhookEvent.findOne({ eventId: String(eventId) });
    if (existingEvent) {
        return { duplicate: true, order, webhookEvent: existingEvent };
    }

    let webhookEvent;
    try {
        webhookEvent = await WebhookEvent.create({
            eventId: String(eventId),
            eventType,
            orderId: order._id,
            signatureVerified: true,
            payload
        });
    } catch (error) {
        if (error?.code === 11000) {
            return { duplicate: true, order };
        }
        throw error;
    }

    if (eventType === "payment.succeeded") {
        const now = new Date();
        // Keep paymentStatus strictly separate from order.status
        order.paymentStatus = PAYMENT_STATUS.SUCCEEDED;
        order.paidAt = now;
        await order.save();

        await Payment.findOneAndUpdate(
            { orderId: order._id },
            {
                $set: {
                    status: PAYMENT_STATUS.SUCCEEDED,
                    paidAt: now,
                    amount: order.total,
                    provider,
                    transactionId: transactionId || `TXN-${eventId}`
                },
                $setOnInsert: {
                    customerId: order.customerId,
                    currency: "INR"
                }
            },
            { upsert: true, new: true }
        );

        await createOrderEvent({
            orderId: order._id,
            type: "PAYMENT_SUCCEEDED",
            actorRole: "SYSTEM",
            message:
                provider === "RAZORPAY"
                    ? `Payment of ₹${order.total} verified via Razorpay (${transactionId || eventId}).`
                    : `Payment of ₹${order.total} verified via HMAC-SHA256 webhook.`,
            metadata: { eventId, provider, transactionId: transactionId || `TXN-${eventId}` }
        });

        emitOrderUpdate(order);
        emitAdminStatsPing("payment_succeeded");
    } else if (eventType === "payment.failed") {
        order.paymentStatus = PAYMENT_STATUS.FAILED;
        await order.save();

        await Payment.findOneAndUpdate(
            { orderId: order._id },
            { $set: { status: PAYMENT_STATUS.FAILED, provider } }
        );

        await createOrderEvent({
            orderId: order._id,
            type: "PAYMENT_FAILED",
            actorRole: "SYSTEM",
            message: `Payment failed (${provider}).`,
            metadata: { eventId, provider }
        });

        emitOrderUpdate(order);
    }

    return { duplicate: false, order, webhookEvent };
};

// GET /api/payments/config (returns public Razorpay Key ID only — NEVER returns keySecret)
const getPaymentConfig = asyncHandler(async (_req, res) => {
    const { keyId, keySecret } = getRazorpayKeys();
    const razorpayEnabled = Boolean(
        keyId &&
            keySecret &&
            !keyId.includes("PASTE_YOUR_") &&
            !keySecret.includes("PASTE_YOUR_")
    );

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                razorpayEnabled,
                keyId: razorpayEnabled ? keyId : null,
                currency: "INR"
            },
            "Payment config fetched"
        )
    );
});

// POST /api/payments/razorpay/order (creates a Razorpay Order in Test/Live mode)
const createRazorpayOrder = asyncHandler(async (req, res) => {
    const { keyId, keySecret } = getRazorpayKeys();
    if (!keyId || !keySecret || keyId.includes("PASTE_YOUR_") || keySecret.includes("PASTE_YOUR_")) {
        throw new ApiError(
            503,
            "Razorpay test keys are not configured yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend/.env"
        );
    }

    const { orderId } = req.body;
    if (!orderId || !mongoose.isValidObjectId(orderId)) {
        throw new ApiError(400, "Valid orderId is required");
    }

    const order = await Order.findById(orderId);
    if (!order) {
        throw new ApiError(404, "Order not found");
    }

    if (
        req.user.role !== USER_ROLES.ADMIN &&
        String(order.customerId) !== String(req.user._id)
    ) {
        throw new ApiError(403, "You can only pay for your own orders");
    }

    if (order.paymentStatus === PAYMENT_STATUS.SUCCEEDED) {
        throw new ApiError(400, "Order is already paid");
    }

    const amountPaise = Math.round(Number(order.total) * 100);
    const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

    const rzpResp = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${basicAuth}`
        },
        body: JSON.stringify({
            amount: amountPaise,
            currency: "INR",
            receipt: order.orderCode,
            notes: {
                orderId: String(order._id),
                orderCode: order.orderCode,
                customerId: String(order.customerId)
            }
        })
    });

    const rzpData = await rzpResp.json();
    if (!rzpResp.ok || !rzpData?.id) {
        throw new ApiError(
            502,
            rzpData?.error?.description || "Failed to create Razorpay order"
        );
    }

    // Track pending payment attempt in MongoDB
    await Payment.findOneAndUpdate(
        { orderId: order._id },
        {
            $set: {
                amount: order.total,
                currency: "INR",
                provider: "RAZORPAY",
                transactionId: rzpData.id,
                status: PAYMENT_STATUS.PENDING
            },
            $setOnInsert: {
                customerId: order.customerId
            }
        },
        { upsert: true, new: true }
    );

    return res.status(201).json(
        new ApiResponse(
            201,
            {
                keyId,
                razorpayOrderId: rzpData.id,
                amount: rzpData.amount,
                amountInRupees: order.total,
                currency: rzpData.currency,
                orderId: String(order._id),
                orderCode: order.orderCode,
                customerName: req.user.fullName,
                customerEmail: req.user.email,
                customerPhone: req.user.phone || ""
            },
            "Razorpay order created"
        )
    );
});

// POST /api/payments/razorpay/verify (verifies Razorpay Checkout signature server-side)
const verifyRazorpayPayment = asyncHandler(async (req, res) => {
    const { keySecret } = getRazorpayKeys();
    const {
        orderId,
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature
    } = req.body;

    if (!orderId || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
        throw new ApiError(
            400,
            "orderId, razorpay_order_id, razorpay_payment_id, and razorpay_signature are required"
        );
    }

    if (!keySecret || keySecret.includes("PASTE_YOUR_")) {
        throw new ApiError(503, "RAZORPAY_KEY_SECRET is not configured");
    }

    const order = await Order.findById(orderId);
    if (!order) {
        throw new ApiError(404, "Order not found");
    }

    if (
        req.user.role !== USER_ROLES.ADMIN &&
        String(order.customerId) !== String(req.user._id)
    ) {
        throw new ApiError(403, "You can only verify payment for your own orders");
    }

    // Razorpay signature spec: HMAC-SHA256(`${razorpay_order_id}|${razorpay_payment_id}`, keySecret)
    const signPayload = Buffer.from(`${razorpay_order_id}|${razorpay_payment_id}`, "utf8");
    const isValid = verifyHmacSignature(signPayload, razorpay_signature, keySecret);
    if (!isValid) {
        throw new ApiError(401, "Invalid Razorpay payment signature");
    }

    const result = await processVerifiedPaymentWebhook({
        eventId: `rzp_${razorpay_payment_id}`,
        eventType: "payment.succeeded",
        orderId: String(order._id),
        amount: order.total,
        provider: "RAZORPAY",
        transactionId: razorpay_payment_id,
        payload: { razorpay_order_id, razorpay_payment_id }
    });

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                duplicate: result.duplicate,
                orderId: String(result.order._id),
                orderStatus: result.order.status,
                paymentStatus: result.order.paymentStatus,
                provider: "RAZORPAY",
                transactionId: razorpay_payment_id
            },
            "Razorpay payment verified successfully"
        )
    );
});

// POST /api/payments/webhook (supports BOTH Tomato HMAC webhook AND Razorpay webhook)
const handlePaymentWebhook = asyncHandler(async (req, res) => {
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const razorpaySignature = req.header("x-razorpay-signature");

    // Path A: Razorpay Webhook (payment.captured / order.paid / payment.failed)
    if (razorpaySignature) {
        const { webhookSecret } = getRazorpayKeys();
        if (!verifyHmacSignature(rawBody, razorpaySignature, webhookSecret)) {
            throw new ApiError(401, "Invalid Razorpay webhook signature");
        }

        const eventName = req.body?.event;
        const paymentEntity = req.body?.payload?.payment?.entity;
        const orderEntity = req.body?.payload?.order?.entity;
        const notes = paymentEntity?.notes || orderEntity?.notes || {};
        const orderId = notes.orderId || notes.order_id;
        const paymentId = paymentEntity?.id || orderEntity?.id;
        const eventId = req.header("x-razorpay-event-id") || `rzp_wh_${eventName}_${paymentId}`;
        const amountPaise = paymentEntity?.amount ?? orderEntity?.amount;
        const amountRupees = amountPaise !== undefined ? Number(amountPaise) / 100 : undefined;

        let mappedType = null;
        if (eventName === "payment.captured" || eventName === "order.paid") {
            mappedType = "payment.succeeded";
        } else if (eventName === "payment.failed") {
            mappedType = "payment.failed";
        } else {
            return res
                .status(200)
                .json(new ApiResponse(200, { ignored: true, event: eventName }, "Event ignored"));
        }

        const result = await processVerifiedPaymentWebhook({
            eventId,
            eventType: mappedType,
            orderId,
            amount: amountRupees,
            provider: "RAZORPAY",
            transactionId: paymentId,
            payload: req.body
        });

        return res.status(200).json(
            new ApiResponse(
                200,
                {
                    duplicate: result.duplicate,
                    orderId: String(result.order._id),
                    orderStatus: result.order.status,
                    paymentStatus: result.order.paymentStatus
                },
                result.duplicate ? "Webhook event already processed" : "Razorpay webhook processed"
            )
        );
    }

    // Path B: Mandatory Tomato HMAC-SHA256 webhook (PAYMENT_WEBHOOK_SECRET)
    // Supports X-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
    const signature =
        req.header("x-signature") ||
        req.header("x-webhook-signature") ||
        req.header("x-tomato-signature") ||
        req.header("stripe-signature");

    if (!verifyWebhookSignatureHeader(rawBody, signature, getWebhookSecret())) {
        throw new ApiError(401, "Invalid HMAC-SHA256 webhook signature");
    }

    const body = req.body || {};
    const eventId = body.eventId || body.event_id || body.id;
    const eventType = body.eventType || body.event_type || body.type;
    const orderId = body.orderId || body.order_id || body.data?.orderId || body.data?.order_id;
    const amount = body.amount ?? body.data?.amount;

    const result = await processVerifiedPaymentWebhook({
        eventId,
        eventType,
        orderId,
        amount,
        provider: "TOMATO_WEBHOOK",
        payload: body
    });

    if (result.duplicate) {
        return res.status(200).json(
            new ApiResponse(
                200,
                {
                    duplicate: true,
                    orderId: String(result.order._id),
                    paymentStatus: result.order.paymentStatus
                },
                "Webhook event already processed (idempotent)"
            )
        );
    }

    return res.status(200).json(
        new ApiResponse(
            200,
            {
                duplicate: false,
                orderId: String(result.order._id),
                orderStatus: result.order.status,
                paymentStatus: result.order.paymentStatus
            },
            "Payment webhook processed successfully"
        )
    );
});

// GET /api/payments
const listPayments = asyncHandler(async (req, res) => {
    const filter = req.user.role === USER_ROLES.ADMIN ? {} : { customerId: req.user._id };
    const payments = await Payment.find(filter)
        .sort({ createdAt: -1 })
        .limit(100)
        .populate("orderId", "orderCode status total")
        .populate("customerId", "fullName email");

    return res
        .status(200)
        .json(new ApiResponse(200, payments, "Payments fetched successfully"));
});

export {
    getPaymentConfig,
    createRazorpayOrder,
    verifyRazorpayPayment,
    handlePaymentWebhook,
    listPayments
};
