export const swaggerSpec = {
    openapi: "3.0.3",
    info: {
        title: "DispatchX – Tomato Order Dispatch & Tracking API",
        version: "1.0.0",
        description:
            "Smart Dispatch. Faster Delivery. Real-Time Intelligence. REST + SSE + Socket.IO API for Tomato food delivery orders, restaurants, riders, payments, AI support, and evaluation."
    },
    servers: [{ url: "http://localhost:8000", description: "Local development server" }],
    components: {
        securitySchemes: {
            bearerAuth: {
                type: "http",
                scheme: "bearer",
                bearerFormat: "JWT"
            }
        }
    },
    paths: {
        "/api/health": {
            get: {
                summary: "Health check",
                tags: ["System"],
                responses: { 200: { description: "Service healthy" } }
            }
        },
        "/api/auth/register": {
            post: {
                summary: "Register user (CUSTOMER, RESTAURANT, RIDER, ADMIN)",
                tags: ["Auth"],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["fullName", "username", "email", "password"],
                                properties: {
                                    fullName: { type: "string" },
                                    username: { type: "string" },
                                    email: { type: "string" },
                                    password: { type: "string" },
                                    role: {
                                        type: "string",
                                        enum: ["CUSTOMER", "RESTAURANT", "RIDER", "ADMIN"]
                                    },
                                    phone: { type: "string" }
                                }
                            }
                        }
                    }
                },
                responses: { 201: { description: "User registered" } }
            }
        },
        "/api/auth/login": {
            post: {
                summary: "Login with email or username and password",
                tags: ["Auth"],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["password"],
                                properties: {
                                    email: { type: "string" },
                                    username: { type: "string" },
                                    password: { type: "string" }
                                }
                            }
                        }
                    }
                },
                responses: { 200: { description: "JWT tokens issued" } }
            }
        },
        "/api/orders": {
            post: {
                summary: "Create order with Idempotency-Key",
                tags: ["Orders"],
                security: [{ bearerAuth: [] }],
                parameters: [
                    {
                        in: "header",
                        name: "Idempotency-Key",
                        required: true,
                        schema: { type: "string" },
                        description: "Unique key to prevent duplicate order creation"
                    }
                ],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["restaurantId", "items"],
                                properties: {
                                    restaurantId: { type: "string" },
                                    deliveryAddress: { type: "string" },
                                    deliveryLocation: {
                                        type: "object",
                                        properties: { lat: { type: "number" }, lng: { type: "number" } }
                                    },
                                    items: {
                                        type: "array",
                                        items: {
                                            type: "object",
                                            properties: {
                                                menuItemId: { type: "string" },
                                                name: { type: "string" },
                                                price: { type: "number" },
                                                quantity: { type: "number" }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                },
                responses: {
                    201: { description: "Order created with id, status, total" },
                    200: { description: "Existing idempotent order returned" }
                }
            },
            get: {
                summary: "List orders scoped to authenticated role",
                tags: ["Orders"],
                security: [{ bearerAuth: [] }],
                responses: { 200: { description: "Paginated orders" } }
            }
        },
        "/api/orders/{id}": {
            get: {
                summary: "Get order details including id, status, total, rider, and events",
                tags: ["Orders"],
                security: [{ bearerAuth: [] }],
                parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
                responses: { 200: { description: "Order details" } }
            }
        },
        "/api/orders/{id}/status": {
            post: {
                summary: "Update order status (PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED)",
                tags: ["Orders"],
                security: [{ bearerAuth: [] }],
                parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["status"],
                                properties: {
                                    status: {
                                        type: "string",
                                        enum: ["ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"]
                                    },
                                    reason: { type: "string" }
                                }
                            }
                        }
                    }
                },
                responses: { 200: { description: "Status updated (READY triggers async BullMQ dispatch)" } }
            }
        },
        "/api/orders/{id}/track": {
            get: {
                summary: "Real-time order tracking via Server-Sent Events (SSE). Socket.IO room: order:{id}",
                tags: ["Orders"],
                security: [{ bearerAuth: [] }],
                parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
                responses: {
                    200: {
                        description: "text/event-stream emitting snapshot, order_update, and location events"
                    }
                }
            }
        },
        "/api/riders/{id}/location": {
            post: {
                summary: "Update rider live location in Redis GEO",
                tags: ["Riders"],
                security: [{ bearerAuth: [] }],
                parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["lat", "lng"],
                                properties: { lat: { type: "number" }, lng: { type: "number" } }
                            }
                        }
                    }
                },
                responses: { 200: { description: "Location updated in Redis GEO and broadcast" } }
            }
        },
        "/api/riders/{id}/offers": {
            get: {
                summary: "Get rider offers (returns offers: [{ offer_id, order_id, ... }])",
                tags: ["Riders"],
                security: [{ bearerAuth: [] }],
                parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
                responses: { 200: { description: "List of rider offers" } }
            }
        },
        "/api/riders/{id}/offers/{offerId}/accept": {
            post: {
                summary: "Atomically accept a pending delivery offer within 30s",
                tags: ["Riders"],
                security: [{ bearerAuth: [] }],
                parameters: [
                    { in: "path", name: "id", required: true, schema: { type: "string" } },
                    { in: "path", name: "offerId", required: true, schema: { type: "string" } }
                ],
                responses: {
                    200: { description: "Offer accepted and order assigned" },
                    409: { description: "Already assigned or capacity exceeded" },
                    410: { description: "Offer expired" }
                }
            }
        },
        "/api/riders/{id}/offers/{offerId}/reject": {
            post: {
                summary: "Reject a pending delivery offer and trigger immediate reassignment",
                tags: ["Riders"],
                security: [{ bearerAuth: [] }],
                parameters: [
                    { in: "path", name: "id", required: true, schema: { type: "string" } },
                    { in: "path", name: "offerId", required: true, schema: { type: "string" } }
                ],
                responses: { 200: { description: "Offer rejected and re-dispatched" } }
            }
        },
        "/api/payments/config": {
            get: {
                summary: "Get public payment gateway configuration (Razorpay enabled flag & keyId)",
                tags: ["Payments"],
                security: [{ bearerAuth: [] }],
                responses: { 200: { description: "Payment configuration" } }
            }
        },
        "/api/payments/razorpay/order": {
            post: {
                summary: "Create a Razorpay order (INR) for an unpaid Tomato order",
                tags: ["Payments"],
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["orderId"],
                                properties: { orderId: { type: "string" } }
                            }
                        }
                    }
                },
                responses: { 201: { description: "Razorpay order created" } }
            }
        },
        "/api/payments/razorpay/verify": {
            post: {
                summary: "Verify Razorpay checkout HMAC-SHA256 signature and mark order paid",
                tags: ["Payments"],
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["orderId", "razorpay_order_id", "razorpay_payment_id", "razorpay_signature"],
                                properties: {
                                    orderId: { type: "string" },
                                    razorpay_order_id: { type: "string" },
                                    razorpay_payment_id: { type: "string" },
                                    razorpay_signature: { type: "string" }
                                }
                            }
                        }
                    }
                },
                responses: { 200: { description: "Payment verified" }, 401: { description: "Invalid signature" } }
            }
        },
        "/api/payments/webhook": {
            post: {
                summary: "Verify HMAC-SHA256 payment webhook (X-Signature: t=<unix>,v1=<hex> or x-razorpay-signature)",
                tags: ["Payments"],
                parameters: [
                    {
                        in: "header",
                        name: "X-Signature",
                        required: true,
                        schema: { type: "string" },
                        description: "t=<unix seconds>,v1=<hex HMAC-SHA256(PAYMENT_WEBHOOK_SECRET, \"<t>.<raw body>\")>"
                    }
                ],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["id", "type", "data"],
                                properties: {
                                    id: { type: "string" },
                                    type: { type: "string", example: "payment.succeeded" },
                                    data: {
                                        type: "object",
                                        properties: {
                                            order_id: { type: "string" },
                                            amount: { type: "number" }
                                        }
                                    }
                                }
                            }
                        }
                    }
                },
                responses: {
                    200: { description: "Webhook processed or safely deduplicated" },
                    401: { description: "Invalid signature" }
                }
            }
        },
        "/api/support/ask": {
            post: {
                summary: "AI customer support backed by live order/rider/ETA tools",
                tags: ["AI Support"],
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["question"],
                                properties: {
                                    question: { type: "string", example: "Where is my order?" },
                                    orderId: { type: "string" }
                                }
                            }
                        }
                    }
                },
                responses: { 200: { description: "Grounded AI response with toolsUsed" } }
            }
        },
        "/api/admin/users/{id}": {
            delete: {
                summary: "Permanently delete a user account (and linked rider/restaurant data) from MongoDB",
                tags: ["Admin"],
                security: [{ bearerAuth: [] }],
                parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
                responses: {
                    200: { description: "User deleted permanently" },
                    400: { description: "Invalid ID or attempted self-delete" },
                    404: { description: "User not found" }
                }
            }
        },
        "/api/eval/actors": {
            post: {
                summary: "Generate evaluation actors (enabled only when ENABLE_EVAL_ENDPOINTS=true)",
                tags: ["Evaluation"],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                properties: {
                                    riders: { type: "number", example: 10 },
                                    restaurants: { type: "number", example: 5 },
                                    customers: { type: "number", example: 10 },
                                    near: {
                                        type: "object",
                                        properties: { lat: { type: "number" }, lng: { type: "number" } }
                                    },
                                    rider_capacity: { type: "number", example: 2 }
                                }
                            }
                        }
                    }
                },
                responses: {
                    201: { description: "Actors generated with IDs and JWT tokens" },
                    403: { description: "Evaluation endpoints disabled" }
                }
            }
        }
    }
};
