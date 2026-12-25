# DispatchX – Real-Time Tomato Order Dispatch & Tracking System

**Smart Dispatch. Faster Delivery. Real-Time Intelligence.**

Full-stack food delivery order dispatch and live tracking platform for **Tomato**, built with React, Tailwind CSS, Node.js, Express, MongoDB, Redis GEO, BullMQ, Socket.IO, Leaflet, Recharts, Jest/Supertest, and Swagger/OpenAPI.

The backend intentionally follows the clean **Chai aur Code** Express + Mongoose project style (`src/app.js`, `src/index.js`, `src/constant.js`, `src/db/`, `src/models/`, `src/controllers/`, `src/routes/`, `src/middleware/`, `src/utils/` with `ApiError`, `ApiResponse`, and `asyncHandler`) so every module is simple, readable, and easy to maintain.

---

## Folder Structure

```text
DispatchX/
├── docker-compose.yml            # MongoDB 7 + Redis 7
├── backend/
│   ├── src/
│   │   ├── index.js              # DB + Redis + HTTP + Socket.IO + BullMQ worker startup
│   │   ├── app.js                # Express app, rawBody capture, routes, /docs, error handler
│   │   ├── constant.js           # Roles, order states, transitions, Redis & queue keys
│   │   ├── db/
│   │   │   ├── index.js          # Mongoose connectDB()
│   │   │   └── redis.js          # ioredis client & BullMQ connection helper
│   │   ├── middleware/
│   │   │   └── auth.middleware.js # verifyJWT + allowRoles
│   │   ├── models/               # 9 Mongoose models (with unique partial indexes)
│   │   ├── controllers/          # Chai aur Code asyncHandler controllers
│   │   ├── routes/               # Express Router files
│   │   ├── utils/                # ApiError, ApiResponse, asyncHandler, dispatchEngine,
│   │   │                         # dispatchQueue, dispatchWorker, riderLocation, socket,
│   │   │                         # eta, aiSupport, swagger, seed
│   │   └── simulator/
│   │       └── dispatchSimulator.js  # 100 riders / 300 orders over 2 min
│   └── tests/
│       └── dispatch.test.js      # Jest + Supertest integration & concurrency tests
└── frontend/
    └── src/
        ├── api/client.js         # Centralized Axios instance
        ├── context/AuthContext.jsx
        ├── components/           # Layout, LiveMap (Leaflet), StatusBadge, ConfirmDialog
        └── pages/                # AuthPage + 4 role dashboards
```

---

## Quick Start

### 1. Start MongoDB and Redis

Using Docker Compose:
```bash
docker compose up -d
```
*(Or point `MONGODB_URI` and `REDIS_URL` in `backend/.env` to your local/cloud MongoDB Atlas and Redis instances.)*

### 2. Backend Setup & Create First Admin

```bash
cd backend
npm install
cp .env.example .env   # Windows: copy .env.example .env
# Fill in MONGODB_URI, REDIS_URL, ACCESS_TOKEN_SECRET, REFRESH_TOKEN_SECRET,
# PAYMENT_WEBHOOK_SECRET, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and optional LLM_API_KEY
npm run create-admin   # Create your real Admin account securely
npm run dev            # Runs at http://localhost:8000 (Swagger UI at /docs)
```

### 3. Frontend Setup

```bash
cd frontend
npm install
npm run dev            # Runs at http://localhost:5173
```

Public registration supports **Customer**, **Restaurant Partner**, and **Delivery Rider** accounts. Admin accounts can only be created via `npm run create-admin` (or with `ADMIN_NAME`, `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` env vars).

---

## Key Architecture & Concurrency Safety

- **Order lifecycle:** `PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED` (with `CANCELLED` where permitted). `paymentStatus` is strictly separate from `status`, and restaurants cannot accept an order until `paymentStatus === "SUCCEEDED"`.
- **Async dispatch:** Marking an order `READY` only enqueues an idempotent BullMQ job (`dispatch-order`) outside the HTTP handler.
- **Redis GEO freshness:** Rider pings (`POST /api/riders/:id/location`) write to Redis GEO (`tomato:riders:geo`) + per-rider metadata hash instead of spamming MongoDB. Riders silent for >60s are marked offline and excluded from dispatch.
- **Zero double assignments & zero capacity violations:**
  1. Unique partial indexes on `RiderOffer`: at most one `PENDING` offer and at most one `ACCEPTED` offer per order.
  2. Three-step atomic conditional `findOneAndUpdate` protocol in `acceptRiderOffer`:
     - Claim `PENDING` offer where `expiresAt > now` (rejects late acceptance with `410`).
     - Increment `Rider.activeOrderCount` only when `activeOrderCount < maxCapacity`.
     - Assign `Order.assignedRiderId` only when `status === "READY"` and `assignedRiderId === null`.
     - Rolls back cleanly if any step fails.
- **Real-time tracking:** Both **Socket.IO** (`order:<id>`, `rider:<id>`, `restaurant:<id>`, `admin:dashboard`) and **SSE** (`GET /api/orders/:id/track`).
- **Payments:** Razorpay Checkout (`POST /api/payments/razorpay/order` + `POST /api/payments/razorpay/verify`) and HMAC-SHA256 webhook verification (`POST /api/payments/webhook` supporting `X-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`, plain hex `x-webhook-signature`, and `x-razorpay-signature`), amount check, and deduplication via unique `WebhookEvent.eventId`.
- **AI support:** `POST /api/support/ask` calls live order/rider/ETA/timeline tools and returns both a grounded answer and a structured `delayClassification` (`category`, `severity`, `isDelayed`, `reason`, `evidence`) for ops.
- **Bonus features:**
  - **Route-aware order batching:** riders with `activeOrderCount === 1` and `maxCapacity >= 2` can be offered a 2nd order from the same restaurant (or ≤1 km pickup) with drop-off ≤2.5 km along the same route, linked via `batchId` and `batchSequence` (`1` / `2`).
  - **Surge-aware assignment:** `calculateCitySurge()` computes demand ratio (`pendingReadyOrders / availableRiders`), widens Redis GEO search radii during spikes (`[8, 15, 25, 45]` km), prefers riders with higher remaining capacity, and logs `surgeMultiplier` / `estimatedBonusPayout` without mutating `order.total`.
  - **Rate limiting:** simple fixed-window middleware (`rateLimit.middleware.js`) with `X-RateLimit-*` and `429` JSON responses on `/api/auth`, `/api/support`, `/api/orders`, and `/api/riders` (exempting `/api/health`, `/api/payments/webhook`, `/api/eval`, and `/docs`).
- **Production hardening:** Startup fails fast if required secrets are missing, public `ADMIN` signup is blocked, and `ENABLE_EVAL_ENDPOINTS` defaults to `false`.
- **AI support (`POST /api/support/ask`):** Supports OpenAI-compatible tool/function calling (`LLM_API_KEY`) and falls back to executing the exact same live DB + Redis tools deterministically when no API key is configured — never inventing order/tracking data.

---

## Mandatory APIs

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/orders` | Create order with `Idempotency-Key` |
| `POST` | `/api/orders/:id/status` | Update order status |
| `POST` | `/api/riders/:id/location` | Update rider live GPS in Redis GEO |
| `GET` | `/api/riders/:id/offers` | Get offers (`{ offers: [{ offer_id, order_id }] }`) |
| `POST` | `/api/riders/:id/offers/:offerId/accept` | Atomic offer acceptance (within 30s) |
| `GET` | `/api/orders/:id` | Order details (`id`, `status`, `total`, timeline) |
| `GET` | `/api/orders/:id/track` | Real-time SSE tracking stream |
| `POST` | `/api/payments/webhook` | HMAC-SHA256 verified payment webhook |
| `POST` | `/api/support/ask` | Grounded AI customer support |
| `POST` | `/api/eval/actors` | Generate evaluation actors (`ENABLE_EVAL_ENDPOINTS=true`) |
| `GET` | `/docs` | Interactive Swagger / OpenAPI UI |

---

## Tests & Simulator

With MongoDB and Redis running:
```bash
cd backend
npm test          # Runs Jest + Supertest suite
npm run simulate  # 100 riders, 300 orders over 120 seconds (prints measured latency & invariants)
```
