import { Router } from "express";
import { askSupport } from "../controllers/support.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

router.route("/ask").post(verifyJWT, askSupport);

export default router;
