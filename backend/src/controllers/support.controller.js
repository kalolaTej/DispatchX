import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { askSupportAssistant } from "../utils/aiSupport.js";

// POST /api/support/ask
const askSupport = asyncHandler(async (req, res) => {
    const question = req.body.question || req.body.message || req.body.prompt;
    const orderId = req.body.orderId || req.body.order_id || null;

    if (!question || !String(question).trim()) {
        throw new ApiError(400, "question is required");
    }

    const result = await askSupportAssistant({
        question: String(question).trim(),
        orderId,
        user: req.user
    });

    return res.status(200).json(
        new ApiResponse(200, result, "Support answer generated from live Tomato data")
    );
});

export { askSupport };
