import jwt from "jsonwebtoken";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { User } from "../models/user.model.js";

export const verifyJWT = asyncHandler(async (req, _, next) => {
    try {
        const token =
            req.cookies?.accessToken ||
            req.header("Authorization")?.replace(/^Bearer\s+/i, "") ||
            req.query?.token;

        if (!token) {
            throw new ApiError(401, "Unauthorized request");
        }

        const decodedToken = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);

        const user = await User.findById(decodedToken?._id).select("-password -refreshToken");

        if (!user) {
            throw new ApiError(401, "Invalid access token");
        }

        if (!user.isActive) {
            throw new ApiError(403, "Account is disabled");
        }

        req.user = user;
        next();
    } catch (error) {
        if (error instanceof ApiError) {
            throw error;
        }
        throw new ApiError(401, error?.message || "Invalid access token");
    }
});

// Simple role-based access check: allowRoles("ADMIN", "RESTAURANT")
export const allowRoles = (...roles) => {
    return (req, _, next) => {
        if (!req.user) {
            return next(new ApiError(401, "Unauthorized request"));
        }
        if (!roles.includes(req.user.role)) {
            return next(new ApiError(403, "You do not have permission for this action"));
        }
        next();
    };
};
