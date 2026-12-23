import { Router } from "express";
import { createEvalActors } from "../controllers/eval.controller.js";

const router = Router();

// Guarded by ENABLE_EVAL_ENDPOINTS=true inside controller
router.route("/actors").post(createEvalActors);

export default router;
