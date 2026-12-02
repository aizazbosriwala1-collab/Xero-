# MASTER XERO API V1 Specification

Version: `1.0.0`  
Base Path: `/api/v1`  
Content-Type: `application/json`

## Architecture & Security Model

```text
Website / Partner App  --->  MASTER XERO API (/api/v1/*)  --->  Core Backend  --->  Supplier Router  --->  Suppliers
```

- **Strict Decoupling**: Websites, partner integrations, and mobile clients communicate exclusively with `MASTER XERO API`. Suppliers, supplier costs, supplier product IDs, and internal routing chains are never exposed.
- **Single Source of Truth**: Telegram Bot, Official Website, and Partner APIs consume identical backend catalog, family grouping, smart pricing, wallet ledger, and multi-supplier order routing services.
- **Authentication**:
  - Public storefront read endpoints (`/categories`, `/products`, `/product/:id`, `/search`, `/quote`) work without authentication or with an optional Partner API key (`X-API-Key: mx_live_xxxxx`) for rate-limit & usage tracking.
  - Account & transaction endpoints (`POST /api/v1/order`, `GET /api/v1/order/:id`, `GET /api/v1/orders`, `GET /api/v1/wallet`, `GET /api/v1/stats`) require either:
    - `X-API-Key: mx_live_xxxxx` (Verified Partner API Key issued in the Partner API Dashboard, bound strictly to `api_clients.user_id`), or
    - `X-API-Key: <MASTER_XERO_API_KEY>` (Master Backend Key for official Website SSR/BFF proxy).
  - Standard `Authorization: Bearer <token>` is also accepted on all authenticated routes.

---

## Rate Limit Headers

When authenticated with a Partner API key (`mx_live_xxxxx`), every response includes:

- `X-RateLimit-Limit`: Maximum requests allowed per minute for this partner key (default `120`).
- `X-RateLimit-Remaining`: Remaining requests in the current 60-second window.
- `X-RateLimit-Reset`: UTC epoch seconds when the rate-limit window resets.
- `X-Master-Xero-Api-Version`: `1.0.0`

When the limit is exceeded, the API returns `HTTP 429 Too Many Requests`:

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

## Complete Endpoint Reference

### 1. `GET /api/v1/`
Returns the API manifest, version, and endpoint directory.

### 2. `GET /api/v1/categories`
Returns all visible V3 categories with grouped `familyCount` and `planCount`.

**Response**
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
    }
  ],
  "totalFamilies": 28,
  "totalPlans": 84
}
```

### 3. `GET /api/v1/products`
Returns Product Families with nested structured Plans (or flat plans with `?flat=true`).

**Query Parameters**
- `categoryId` (optional) — filter by category ID (e.g. `cat_ai-tools`, `cat_streaming`, `cat_xero-exclusive`)
- `family` (optional) — fetch a single family by `familyKey` (returns `404` if not found)
- `featured=true` (optional) — filter featured product families
- `flat=true` (optional) — include flattened `plans` array alongside `families`
- `page` (default `1`), `pageSize` (default `20`, max `100`)

### 4. `GET /api/v1/product/:id`
Returns a single product plan (`id`) along with its parent Product Family and sibling tier plans. Also accessible via `GET /api/v1/products/:id` or `GET /api/v1/product?id=...`.

**Response**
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

### 5. `GET /api/v1/search`
Fast indexed search returning matching **Product Families** ranked by exact brand match, prefix match, and plan count.

**Query Parameters**
- `q` / `query` — search keyword (e.g. `muse`, `chatgpt`, `claude`, `canva`, `spotify`)
- `categoryId` (optional)
- `page` (default `1`), `pageSize` (default `12`, max `50`)

### 6. `GET /api/v1/quote`
Returns live retail pricing and stock availability for a specific plan (`productId`) and `quantity`. Zero supplier cost exposure.

**Query Parameters**
- `productId` (required)
- `quantity` (default `1`, `1..50`)

**Response**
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

### 7. `POST /api/v1/order` _(Authenticated)_
Executes a purchase through the atomic wallet ledger and multi-supplier failover router (`orderService.checkout`).

**Body**
```json
{
  "productId": "sp_muse_1b",
  "quantity": 1,
  "customerEmail": "customer@example.com",
  "idempotencyKey": "ord_partner_20261201_0001",
  "expectedUnitPrice": "2.50"
}
```
_(Note: when using a Partner API key `mx_live_xxxxx`, `userId` is bound server-side from `api_clients.user_id`. When using the Master Website key, pass `userId` in the request body or `X-User-Id` header.)_

### 8. `GET /api/v1/order/:id` & `GET /api/v1/order?id=...` _(Authenticated)_
Returns sanitized order status and decrypted `deliveredItems` for the authorized owner or Master key.

### 9. `GET /api/v1/orders` _(Authenticated)_
Lists recent orders for the authenticated user (`?limit=20`). Internal supplier costs and supplier IDs are strictly stripped.

### 10. `GET /api/v1/wallet` _(Authenticated)_
Returns wallet `balance`, `locked`, `available` (`USDT`), and recent ledger `history`.

### 11. `GET /api/v1/stats` _(Authenticated)_
Returns public storefront catalog totals (`categoriesCount`, `familiesCount`, `plansCount`), scoped `account` summary (`walletBalanceUsdt`, `walletAvailableUsdt`, `ordersCount`), and `partner` usage metrics (`requestsToday`, `ordersToday`, `revenueTodayUsdt`, `rateLimitPerMin`) when called with a Partner API key.
