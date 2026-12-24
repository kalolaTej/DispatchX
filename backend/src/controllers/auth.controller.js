import jwt from "jsonwebtoken";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { User } from "../models/user.model.js";
import { Rider } from "../models/rider.model.js";
import { Restaurant } from "../models/restaurant.model.js";
import { USER_ROLES, DEFAULT_CITY_CENTER } from "../constant.js";

const generateAccessAndRefreshTokens = async (userId) => {
    try {
        const user = await User.findById(userId);
        const accessToken = user.generateAccessToken();
        const refreshToken = user.generateRefreshToken();

        user.refreshToken = refreshToken;
        await user.save({ validateBeforeSave: false });

        return { accessToken, refreshToken };
    } catch (error) {
        throw new ApiError(500, "Something went wrong while generating tokens");
    }
};

const isProd = process.env.NODE_ENV === "production";
const cookieOptions = {
    httpOnly: true,
    sameSite: isProd ? "none" : "lax",
    secure: isProd
};

const registerUser = asyncHandler(async (req, res) => {
    const {
        fullName,
        email,
        username,
        password,
        role = USER_ROLES.CUSTOMER,
        phone = "",
        address = "",
        location,
        vehicleType = "BIKE",
        vehicleNumber = "",
        maxCapacity = 2,
        restaurantName,
        cuisine = "Indian & Fast Food"
    } = req.body;

    if ([fullName, email, username, password].some((field) => !field || String(field).trim() === "")) {
        throw new ApiError(400, "fullName, email, username, and password are required");
    }

    if (!Object.values(USER_ROLES).includes(role)) {
        throw new ApiError(400, "Invalid user role");
    }

    // Production security: block public self-registration as ADMIN
    if (role === USER_ROLES.ADMIN) {
        throw new ApiError(403, "Admin accounts cannot be created via public registration. Use `npm run create-admin`.");
    }

    const normalizedEmail = email.toLowerCase().trim();
    const normalizedUsername = username.toLowerCase().trim();

    const existedUser = await User.findOne({
        $or: [{ username: normalizedUsername }, { email: normalizedEmail }]
    });

    if (existedUser) {
        throw new ApiError(409, "User with email or username already exists");
    }

    const coords = {
        lat: Number(location?.lat ?? DEFAULT_CITY_CENTER.lat),
        lng: Number(location?.lng ?? DEFAULT_CITY_CENTER.lng)
    };

    const user = await User.create({
        fullName: fullName.trim(),
        email: normalizedEmail,
        username: normalizedUsername,
        password,
        role,
        phone,
        address,
        location: coords
    });

    let riderProfile = null;
    let restaurantProfile = null;

    if (role === USER_ROLES.RIDER) {
        riderProfile = await Rider.create({
            userId: user._id,
            name: user.fullName,
            phone: user.phone,
            vehicleType,
            vehicleNumber: vehicleNumber || `GJ01-TM-${Math.floor(1000 + Math.random() * 9000)}`,
            maxCapacity: Number(maxCapacity) || 2,
            isOnline: false,
            lastLocation: coords
        });
    }

    if (role === USER_ROLES.RESTAURANT) {
        restaurantProfile = await Restaurant.create({
            ownerId: user._id,
            name: restaurantName || `${user.fullName} Kitchen`,
            cuisine,
            address: address.trim() || "Address pending",
            location: coords,
            phone: user.phone
        });
    }

    const { accessToken, refreshToken } = await generateAccessAndRefreshTokens(user._id);
    const createdUser = await User.findById(user._id).select("-password -refreshToken");

    return res
        .status(201)
        .cookie("accessToken", accessToken, cookieOptions)
        .cookie("refreshToken", refreshToken, cookieOptions)
        .json(
            new ApiResponse(
                201,
                {
                    user: createdUser,
                    rider: riderProfile,
                    restaurant: restaurantProfile,
                    accessToken,
                    refreshToken
                },
                "User registered successfully"
            )
        );
});

const loginUser = asyncHandler(async (req, res) => {
    const { email, username, password } = req.body;

    if (!username && !email) {
        throw new ApiError(400, "Username or email is required");
    }

    if (!password) {
        throw new ApiError(400, "Password is required");
    }

    const query = [];
    if (email) query.push({ email: email.toLowerCase().trim() });
    if (username) query.push({ username: username.toLowerCase().trim() });

    const user = await User.findOne({ $or: query });
    if (!user) {
        throw new ApiError(404, "User does not exist");
    }

    if (!user.isActive) {
        throw new ApiError(403, "Account is disabled");
    }

    const isPasswordValid = await user.isPasswordCorrect(password);
    if (!isPasswordValid) {
        throw new ApiError(401, "Invalid user credentials");
    }

    const { accessToken, refreshToken } = await generateAccessAndRefreshTokens(user._id);
    const loggedInUser = await User.findById(user._id).select("-password -refreshToken");

    let rider = null;
    let restaurant = null;
    if (loggedInUser.role === USER_ROLES.RIDER) {
        rider = await Rider.findOne({ userId: loggedInUser._id });
    } else if (loggedInUser.role === USER_ROLES.RESTAURANT) {
        restaurant = await Restaurant.findOne({ ownerId: loggedInUser._id });
    }

    return res
        .status(200)
        .cookie("accessToken", accessToken, cookieOptions)
        .cookie("refreshToken", refreshToken, cookieOptions)
        .json(
            new ApiResponse(
                200,
                {
                    user: loggedInUser,
                    rider,
                    restaurant,
                    accessToken,
                    refreshToken
                },
                "User logged in successfully"
            )
        );
});

const logoutUser = asyncHandler(async (req, res) => {
    await User.findByIdAndUpdate(
        req.user._id,
        { $unset: { refreshToken: 1 } },
        { new: true }
    );

    return res
        .status(200)
        .clearCookie("accessToken", cookieOptions)
        .clearCookie("refreshToken", cookieOptions)
        .json(new ApiResponse(200, {}, "User logged out successfully"));
});

const refreshAccessToken = asyncHandler(async (req, res) => {
    const incomingToken = req.cookies?.refreshToken || req.body?.refreshToken;

    if (!incomingToken) {
        throw new ApiError(401, "Unauthorized request: refresh token missing");
    }

    try {
        const decoded = jwt.verify(incomingToken, process.env.REFRESH_TOKEN_SECRET);

        const user = await User.findById(decoded?._id);
        if (!user || incomingToken !== user.refreshToken) {
            throw new ApiError(401, "Invalid or expired refresh token");
        }

        const { accessToken, refreshToken } = await generateAccessAndRefreshTokens(user._id);

        return res
            .status(200)
            .cookie("accessToken", accessToken, cookieOptions)
            .cookie("refreshToken", refreshToken, cookieOptions)
            .json(
                new ApiResponse(
                    200,
                    { accessToken, refreshToken },
                    "Access token refreshed"
                )
            );
    } catch (error) {
        throw new ApiError(401, error?.message || "Invalid refresh token");
    }
});

const getCurrentUser = asyncHandler(async (req, res) => {
    let rider = null;
    let restaurant = null;

    if (req.user.role === USER_ROLES.RIDER) {
        rider = await Rider.findOne({ userId: req.user._id });
    } else if (req.user.role === USER_ROLES.RESTAURANT) {
        restaurant = await Restaurant.findOne({ ownerId: req.user._id });
    }

    return res.status(200).json(
        new ApiResponse(
            200,
            { user: req.user, rider, restaurant },
            "Current user fetched successfully"
        )
    );
});

const updateMyLocation = asyncHandler(async (req, res) => {
    const lat = Number(req.body.location?.lat ?? req.body.lat);
    const lng = Number(req.body.location?.lng ?? req.body.lng);
    const address = req.body.address !== undefined ? String(req.body.address).trim() : undefined;

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        throw new ApiError(400, "Valid latitude (lat) and longitude (lng) are required");
    }

    const updateFields = {
        location: { lat, lng }
    };
    if (address !== undefined) {
        updateFields.address = address;
    }

    const updatedUser = await User.findByIdAndUpdate(
        req.user._id,
        { $set: updateFields },
        { new: true }
    ).select("-password -refreshToken");

    return res.status(200).json(
        new ApiResponse(200, { user: updatedUser }, "Delivery location saved successfully")
    );
});

export {
    registerUser,
    loginUser,
    logoutUser,
    refreshAccessToken,
    getCurrentUser,
    updateMyLocation
};
