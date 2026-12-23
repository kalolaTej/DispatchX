import { Router } from "express";
import {
    getPaymentConfig,
    createRazorpayOrder,
    verifyRazorpayPayment,
    handlePaymentWebhook,
    listPayments
} from "../controllers/payment.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

// Public webhook endpoint protected by HMAC-SHA256 (Razorpay or PAYMENT_WEBHOOK_SECRET)
router.route("/webhook").post(handlePaymentWebhook);

// Secured payment endpoints
router.route("/config").get(verifyJWT, getPaymentConfig);
router.route("/razorpay/order").post(verifyJWT, createRazorpayOrder);
router.route("/razorpay/verify").post(verifyJWT, verifyRazorpayPayment);
router.route("/").get(verifyJWT, listPayments);

export default router;
