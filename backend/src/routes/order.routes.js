import { Router } from "express";
import {
    createOrder,
    listOrders,
    getOrderById,
    updateOrderStatus,
    trackOrderStream
} from "../controllers/order.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

router.use(verifyJWT);

router.route("/").get(listOrders).post(createOrder);
router.route("/:id").get(getOrderById);
router.route("/:id/status").post(updateOrderStatus);
router.route("/:id/track").get(trackOrderStream);

export default router;
