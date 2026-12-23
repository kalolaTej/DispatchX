import { Router } from "express";
import {
    getRestaurants,
    getRestaurantById,
    getMyRestaurant,
    createRestaurant,
    updateRestaurant,
    getMenuItems,
    createMenuItem
} from "../controllers/restaurant.controller.js";
import { verifyJWT, allowRoles } from "../middleware/auth.middleware.js";

const router = Router();

router.route("/").get(getRestaurants).post(verifyJWT, allowRoles("RESTAURANT", "ADMIN"), createRestaurant);
router.route("/me/profile").get(verifyJWT, allowRoles("RESTAURANT", "ADMIN"), getMyRestaurant);
router.route("/:id").get(getRestaurantById).patch(verifyJWT, allowRoles("RESTAURANT", "ADMIN"), updateRestaurant);
router.route("/:id/menu").get(getMenuItems).post(verifyJWT, allowRoles("RESTAURANT", "ADMIN"), createMenuItem);

export default router;
