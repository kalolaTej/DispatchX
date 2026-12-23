import { Router } from "express";
import {
    getAdminStats,
    getDispatchAnalytics,
    getDelayedOrders,
    getPendingAssignments,
    listUsers,
    updateUserStatus,
    deleteUser
} from "../controllers/admin.controller.js";
import { verifyJWT, allowRoles } from "../middleware/auth.middleware.js";

const router = Router();

router.use(verifyJWT, allowRoles("ADMIN"));

router.route("/stats").get(getAdminStats);
router.route("/analytics").get(getDispatchAnalytics);
router.route("/dispatch-metrics").get(getDispatchAnalytics);
router.route("/delayed-orders").get(getDelayedOrders);
router.route("/pending-assignments").get(getPendingAssignments);
router.route("/users").get(listUsers);
router.route("/users/:id").patch(updateUserStatus).delete(deleteUser);

export default router;
