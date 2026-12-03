# MASTER XERO API V1 Specification

Version: `1.0.0`  
Base Path: `/api/v1`  
Content-Type: `application/json`  
OpenAPI Spec: [`docs/openapi/master-xero-v1.yaml`](./openapi/master-xero-v1.yaml)  
Postman Collection: [`docs/postman/master-xero-v1.postman_collection.json`](./postman/master-xero-v1.postman_collection.json)  
Developer Portal: [`docs/portal/README.md`](./portal/README.md)  
Error Reference: [`docs/MASTER_XERO_ERROR_CODES.md`](./MASTER_XERO_ERROR_CODES.md)

---

## 1. Architecture & Security Model

```text
Website / Partner App  --->  MASTER XERO API (/api/v1/*)
```

- **Strict Decoupling**: Websites, partner integrations, and mobile clients communicate exclusively with `MASTER XERO API`. All upstream sourcing, routing, cost, and fulfillment logic is completely abstracted and never exposed.
- **Single Source of Truth**: Telegram Bot, Official Website, and Partner APIs consume identical backend catalog, family grouping, loss-proof smart pricing, wallet ledger, and instant fulfillment services.
- **CORS Support**: All `/api/v1/*` responses include:
  - `Access-Control-Allow-Origin: *`
  - `Access-Control-Allow-Methods: GET, POST, OPTIONS`
  - `Access-Control-Allow-Headers: Content-Type, X-API-Key, Authorization, X-User-Id`
  - `X-Master-Xero-Api-Version: 1.0.0`

---

## 2. Authentication Modes

| Mode | Key Format | Header Options | User Scoping (`userId`) | Use Case |
| :--- | :--- | :--- | :--- | :--- |
| **Partner API Key (`CLIENT`)** | `mx_live_<32_hex>` | `X-API-Key` or `Authorization: Bearer` | Locked server-side to `api_clients.user_id` | Third-party resellers, partner apps, automated scripts |
| **Master Website Key (`MASTER`)** | `MASTER_XERO_API_KEY` | `X-API-Key` or `Authorization: Bearer` | Supplied per request via `userId` (body/query) or `X-User-Id` header | Official Website SSR/BFF backend |
| **Public Read (Unauthenticated)** | None | — | Not applicable | Browsing `/categories`, `/products`, `/product/:id`, `/search`, `/quote` |

> Note: Sending an invalid or revoked key on **any** `/api/v1/*` route (including public catalog routes) immediately returns `401 Unauthorized`.

---

## 3. Rate Limit Headers

When authenticated with a Partner API key (`mx_live_xxxxx`), every response includes:

- `X-RateLimit-Limit`: Maximum requests allowed per 60-second window for this partner key (default `120`).
- `X-RateLimit-Remaining`: Remaining requests in the current 60-second window.
- `X-RateLimit-Reset`: UTC epoch seconds when the current rate-limit window resets.
- `X-Master-Xero-Api-Version`: `1.0.0`

When exceeded, the API returns `HTTP 429 Too Many Requests`:

```json
{
  "ok": false,
  "error": "Rate limit exceeded (120 requests/min). Retry after reset window.",
  "rateLimit": {
    "limit": 120,
    "remaining": 0,
    "resetEpochSeconds": 1764648060
  }
}
```

---

## 4. Complete Endpoint Reference

### 4.1 `GET /api/v1/` — API Manifest
Returns API version, architecture overview, and endpoint directory.

**Response (`200 OK`)**
```json
{
  "ok": true,
  "api": "MASTER XERO API V1",
  "version": "1.0.0",
  "architecture": "Website / Application -> MASTER XERO API V1",
  "endpoints": {
    "public": [
      "GET /api/v1/categories",
      "GET /api/v1/products",
      "GET /api/v1/product/:id",
      "GET /api/v1/search",
      "GET /api/v1/quote"
    ],
    "authenticated": [
      "POST /api/v1/order",
      "GET /api/v1/order/:id",
      "GET /api/v1/orders",
      "GET /api/v1/wallet",
      "GET /api/v1/stats"
    ]
  }
}
```

---

### 4.2 `GET /api/v1/categories` — Store Categories
Returns all visible V3 storefront categories with grouped `familyCount` and `planCount`.

**Response (`200 OK`)**
```json
{
  "ok": true,
  "categories": [
    {
      "id": "cat_ai-tools",
      "slug": "ai-tools",
      "name": "🧠 AI & Bots",
      "familyCount": 12,
      "planCount": 34
    },
    {
      "id": "cat_streaming",
      "slug": "streaming",
      "name": "🎬 Streaming",
      "familyCount": 6,
      "planCount": 18
    }
  ],
  "totalFamilies": 28,
  "totalPlans": 84
}
```

---

### 4.3 `GET /api/v1/products` — Product Families & Plans
Returns Product Families with nested structured Plans (or flat `plans` array when `flat=true`).

**Query Parameters**
| Parameter | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `categoryId` | `string` | — | Filter by V3 category ID (e.g., `cat_ai-tools`, `cat_streaming`, `cat_xero-exclusive`) |
| `family` | `string` | — | Fetch a single family by `familyKey` (e.g., `muse_ai`). Returns `404` if not found |
| `featured` | `string` (`"true"`) | — | Return only featured product families |
| `flat` | `string` (`"true"`) | — | Include a flattened `plans` array alongside `families` |
| `page` | `integer` | `1` | 1-indexed page number |
| `pageSize` | `integer` | `20` | Items per page (`1..100`) |

**Response (`200 OK` — Paginated List)**
```json
{
  "ok": true,
  "page": 1,
  "pageSize": 20,
  "totalFamilies": 1,
  "totalPages": 1,
  "families": [
    {
      "familyKey": "muse_ai",
      "familyName": "Muse AI",
      "iconEmoji": "🧠",
      "categoryId": "cat_ai-tools",
      "categorySlug": "ai-tools",
      "categoryName": "🧠 AI & Bots",
      "planCount": 2,
      "minPrice": "2.50",
      "maxPrice": "9.90",
      "inStockCount": 2,
      "isFeatured": true,
      "plans": [
        {
          "id": "sp_muse_1b",
          "name": "Muse AI 1B",
          "planLabel": "1 Billion Tokens",
          "tierBadge": "🥉",
          "description": "Muse AI 1 Billion Tokens — Instant delivery",
          "categoryId": "cat_ai-tools",
          "categoryName": "🧠 AI & Bots",
          "sellingPrice": "2.50",
          "currency": "USDT",
          "stock": 25,
          "isUnlimited": false,
          "requiresEmail": false,
          "duration": "1 Month",
          "warrantySummary": "Full Warranty",
          "isFeatured": true,
          "isAvailable": true,
          "sortWeight": 1000000000
        }
      ]
    }
  ]
}
```

---

### 4.4 `GET /api/v1/product/:id` — Single Product / Plan Detail
Returns a single product plan (`id`) along with its parent Product Family and sibling tier plans. Also accessible via `GET /api/v1/products/:id` and `GET /api/v1/product?id=...` (or `?productId=...`). If `:id` matches a `familyKey`, the primary plan and full family are returned.

**Response (`200 OK`)**
```json
{
  "ok": true,
  "product": {
    "id": "sp_muse_1b",
    "name": "Muse AI 1B",
    "planLabel": "1 Billion Tokens",
    "tierBadge": "🥉",
    "description": "Muse AI 1 Billion Tokens — Instant delivery",
    "categoryId": "cat_ai-tools",
    "categoryName": "🧠 AI & Bots",
    "sellingPrice": "2.50",
    "currency": "USDT",
    "stock": 25,
    "isUnlimited": false,
    "requiresEmail": false,
    "duration": "1 Month",
    "warrantySummary": "Full duration replacement warranty",
    "isFeatured": true,
    "isAvailable": true,
    "sortWeight": 1000000000,
    "familyKey": "muse_ai",
    "familyName": "Muse AI"
  },
  "family": {
    "familyKey": "muse_ai",
    "familyName": "Muse AI",
    "iconEmoji": "🧠",
    "categoryId": "cat_ai-tools",
    "categorySlug": "ai-tools",
    "categoryName": "🧠 AI & Bots",
    "planCount": 5,
    "minPrice": "2.50",
    "maxPrice": "35.00",
    "plans": []
  }
}
```

**Errors:** `400` (missing id), `404` (product not found or frozen/unavailable).

---

### 4.5 `GET /api/v1/search` — Fast Indexed Family Search
Searches product families and plans by keyword, ranked by exact brand match, prefix match, and plan count.

**Query Parameters**
| Parameter | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `q`, `query`, `keyword`, or `search` | `string` | `""` | Search keyword (max 120 chars, e.g. `muse`, `chatgpt`, `claude`) |
| `categoryId` | `string` | — | Optional category filter |
| `page` | `integer` | `1` | Page number |
| `pageSize` | `integer` | `12` | Results per page (`1..50`) |

**Response (`200 OK`)**
```json
{
  "ok": true,
  "query": "muse",
  "page": 1,
  "pageSize": 12,
  "total": 1,
  "totalPages": 1,
  "families": [
    {
      "familyKey": "muse_ai",
      "familyName": "Muse AI",
      "iconEmoji": "🧠",
      "categoryId": "cat_ai-tools",
      "categorySlug": "ai-tools",
      "categoryName": "🧠 AI & Bots",
      "planCount": 2,
      "minPrice": "2.50",
      "maxPrice": "9.90",
      "inStockCount": 2,
      "isFeatured": true,
      "plans": [
        {
          "id": "sp_muse_1b",
          "name": "Muse AI 1B",
          "planLabel": "1 Billion Tokens",
          "sellingPrice": "2.50",
          "currency": "USDT",
          "stock": 25,
          "isAvailable": true
        }
      ]
    }
  ]
}
```

---

### 4.6 `GET /api/v1/quote` — Live Price & Stock Quote
Returns real-time retail USDT pricing (`sellingPrice * quantity`) and stock availability. Zero supplier cost exposure.

**Query Parameters**
- `productId` (`string`, required)
- `quantity` (`integer`, optional, default `1`, clamped `1..50`)

**Response (`200 OK`)**
```json
{
  "ok": true,
  "quote": {
    "productId": "sp_muse_1b",
    "name": "Muse AI 1B",
    "planLabel": "1 Billion Tokens",
    "categoryId": "cat_ai-tools",
    "categoryName": "🧠 AI & Bots",
    "unitPrice": "2.50",
    "quantity": 2,
    "totalPrice": "5.00",
    "currency": "USDT",
    "inStock": true,
    "stock": 25,
    "isUnlimited": false,
    "requiresEmail": false,
    "duration": "1 Month"
  }
}
```

---

### 4.7 `POST /api/v1/order` *(Authenticated)* — Place Order
Executes a purchase through the atomic USDT wallet ledger and multi-supplier failover router (`orderService.checkout`).

**Request Body (`application/json`)**
| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `productId` | `string` | Yes | Local plan ID (e.g. `sp_muse_1b`) |
| `quantity` | `integer` | No (default `1`) | Integer `1..50` |
| `customerEmail` | `string` | Conditional | Required if `product.requiresEmail === true` |
| `idempotencyKey` | `string` | Recommended | Unique client key to prevent double-orders on retry |
| `expectedUnitPrice` | `string` | Optional | Price protection check (fails cleanly if price moved) |
| `userId` | `string` | Master key only | End-user ID (ignored for Partner `mx_live_*` keys) |

**Response (`200 OK`)**
```json
{
  "ok": true,
  "order": {
    "id": "ord_1764648000_ab12c",
    "orderId": "ord_1764648000_ab12c",
    "status": "COMPLETED",
    "totalCharged": "2.50",
    "currency": "USDT",
    "deliveredItems": ["MUSE-TOKEN-KEY-001"],
    "message": "Order fulfilled and delivered."
  }
}
```

---

### 4.8 `GET /api/v1/order/:id` & `GET /api/v1/order?id=...` *(Authenticated)* — Order Detail & Credentials
Returns sanitized order status and decrypted `deliveredItems` for the owning user (`CLIENT` mode) or any order (`MASTER` mode). Returns `403` if a Partner attempts to read another user's order or lacks required scopes, or `404` if not found.

**Response (`200 OK`)**
```json
{
  "ok": true,
  "order": {
    "id": "ord_1764648000_ab12c",
    "userId": "911252228",
    "productId": "sp_muse_1b",
    "productName": "Muse AI 1B",
    "quantity": 1,
    "unitPrice": "2.50",
    "totalPrice": "2.50",
    "currency": "USDT",
    "status": "COMPLETED",
    "deliveredItems": ["MUSE-TOKEN-KEY-001"],
    "createdAt": "2026-12-02T04:00:00.000Z"
  }
}
```

---

### 4.9 `GET /api/v1/orders` *(Authenticated)* — Order History
Lists up to 50 (`?limit=20`, max `50`) recent orders for the authenticated user with decrypted credentials and zero supplier fields.

**Response (`200 OK`)**
```json
{
  "ok": true,
  "orders": [
    {
      "id": "ord_1764648000_ab12c",
      "productId": "sp_muse_1b",
      "productName": "Muse AI 1B",
      "quantity": 1,
      "unitPrice": "2.50",
      "totalPrice": "2.50",
      "currency": "USDT",
      "status": "COMPLETED",
      "deliveredItems": ["MUSE-TOKEN-KEY-001"],
      "createdAt": "2026-12-02T04:00:00.000Z"
    }
  ]
}
```

---

### 4.10 `GET /api/v1/wallet` *(Authenticated)* — Wallet Balance & Ledger
Returns the authenticated account's `USDT` `balance`, `locked`, `available`, and up to 50 (`?limit=10`, max `50`) ledger entries (`CREDIT`, `LOCK`, `DEBIT`, `UNLOCK`).

**Response (`200 OK`)**
```json
{
  "ok": true,
  "wallet": {
    "userId": "911252228",
    "currency": "USDT",
    "balance": "47.50",
    "locked": "0.00",
    "available": "47.50"
  },
  "history": [
    {
      "id": "led_1764648000_1",
      "entryType": "DEBIT",
      "amount": "2.5000",
      "balanceAfter": "47.5000",
      "reason": "Purchase order ord_1764648000_ab12c",
      "createdAt": "2026-12-02T04:00:00.000Z"
    }
  ]
}
```

---

### 4.11 `GET /api/v1/stats` *(Authenticated)* — Store, Account & Partner Usage Metrics
Returns storefront catalog totals (`categoriesCount`, `familiesCount`, `plansCount`), `account` balance/orders summary, and real-time `partner` metrics (`requestsToday`, `totalRequests`, `ordersToday`, `totalOrders`, `revenueTodayUsdt`, `totalRevenueUsdt`, `rateLimitPerMin`) when authenticated via a Partner API key.

**Response (`200 OK`)**
```json
{
  "ok": true,
  "store": {
    "categoriesCount": 9,
    "familiesCount": 45,
    "plansCount": 180
  },
  "account": {
    "userId": "911252228",
    "walletBalanceUsdt": "47.50",
    "walletAvailableUsdt": "47.50",
    "ordersCount": 4
  },
  "partner": {
    "partnerId": "mxp_mx5oglhr_j1o6",
    "partnerName": "Official Partner Store",
    "keyPrefix": "mx_live_aff7c8...5f86",
    "isActive": true,
    "rateLimitPerMin": 120,
    "requestsToday": 42,
    "totalRequests": 310,
    "ordersToday": 3,
    "totalOrders": 19,
    "revenueTodayUsdt": "29.70",
    "totalRevenueUsdt": "188.10"
  }
}
```
