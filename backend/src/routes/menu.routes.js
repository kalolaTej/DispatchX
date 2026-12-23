import { Router } from "express";
import { updateMenuItem, deleteMenuItem } from "../controllers/restaurant.controller.js";
import { verifyJWT, allowRoles } from "../middleware/auth.middleware.js";

const router = Router();

router.use(verifyJWT, allowRoles("RESTAURANT", "ADMIN"));

router.route("/:itemId").patch(updateMenuItem).delete(deleteMenuItem);

export default router;
