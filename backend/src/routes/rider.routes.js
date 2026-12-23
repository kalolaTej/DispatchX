import { Router } from "express";
import {
    listRiders,
    getMyRiderProfile,
    getRiderById,
    toggleRiderAvailability,
    updateRiderLocation,
    getRiderLocation,
    getRiderOffers,
    acceptOffer,
    rejectOffer,
    getRiderAssignedOrders
} from "../controllers/rider.controller.js";
import { verifyJWT, allowRoles } from "../middleware/auth.middleware.js";

const router = Router();

router.use(verifyJWT);

router.route("/").get(allowRoles("ADMIN"), listRiders);
router.route("/me").get(allowRoles("RIDER", "ADMIN"), getMyRiderProfile);
router.route("/:id").get(getRiderById);
router.route("/:id/availability").patch(allowRoles("RIDER", "ADMIN"), toggleRiderAvailability);
router.route("/:id/location").get(getRiderLocation).post(allowRoles("RIDER", "ADMIN"), updateRiderLocation);
router.route("/:id/orders").get(allowRoles("RIDER", "ADMIN"), getRiderAssignedOrders);
router.route("/:id/offers").get(allowRoles("RIDER", "ADMIN"), getRiderOffers);
router.route("/:id/offers/:offerId/accept").post(allowRoles("RIDER", "ADMIN"), acceptOffer);
router.route("/:id/offers/:offerId/reject").post(allowRoles("RIDER", "ADMIN"), rejectOffer);

export default router;
