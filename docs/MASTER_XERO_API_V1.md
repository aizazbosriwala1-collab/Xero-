# MASTER XERO API V1 Specification

Version: `1.0.0`  
Base Path: `/api/v1`

## Architecture & Security Model

```
Website / Client  --->  MASTER XERO API (/api/v1/*)  --->  Backend Services  --->  Supplier Router  --->  Suppliers
```

- **Strict Decoupling**: Clients and websites communicate exclusively with `MASTER XERO API`. Suppliers, supplier costs, supplier product IDs, and internal routing chains are never exposed.
- **Single Source of Truth**: Telegram Bot and Website consume identical backend catalog, family grouping, pricing, wallet ledger, and order routing services.
- **Authentication**:
  - Public storefront read endpoints (`/categories`, `/products`, `/search`, `/quote`) do not expose any account/supplier secrets.
  - Account & transaction endpoints (`/order`, `/orders`, `/wallet`, `/stats`) require either:
    - `X-API-Key: <MASTER_XERO_API_KEY>` (or `Authorization: Bearer <token>`), or
    - A hashed client API key stored in `api_clients` (locked strictly to `api_clients.user_id`).

---

## Endpoints

### 1. `GET /api/v1/`
Returns API manifest and endpoint directory.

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
- `categoryId` (optional) — filter by category ID (e.g. `cat_ai-tools`, `cat_xero-exclusive`)
- `family` (optional) — fetch a single family by `familyKey` (returns `404` if not found)
- `featured=true` (optional)
- `flat=true` (optional) — include flattened `plans` array alongside `families`
- `page` (default `1`), `pageSize` (default `20`, max `100`)

### 4. `GET /api/v1/search`
Fast indexed search returning matching **Product Families**.

**Query Parameters**
- `q` / `query` — search keyword (e.g. `muse`, `chatgpt`, `canva`, `spotify`)
- `categoryId` (optional)
- `page` (default `1`), `pageSize` (default `12`, max `50`)

### 5. `GET /api/v1/quote`
Returns live retail pricing and availability for a specific plan (`productId`) and `quantity`. Zero supplier cost exposure.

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
    "quantity": 1,
    "totalPrice": "2.50",
    "currency": "USDT",
    "inStock": true,
    "stock": 25,
    "isUnlimited": false,
    "requiresEmail": false,
    "duration": "1 Month"
  }
}
```

### 6. `POST /api/v1/order` _(Authenticated)_
Executes purchase through the core wallet ledger and multi-supplier failover router (`orderService.checkout`).

**Body**
```json
{
  "userId": "tg_or_web_user_id",
  "productId": "sp_muse_1b",
  "quantity": 1,
  "customerEmail": "optional@example.com",
  "idempotencyKey": "web_order_unique_123"
}
```
_(Note: when using a per-client key from `api_clients`, `userId` is enforced server-side from `api_clients.user_id`.)_

### 7. `GET /api/v1/order/:id` & `GET /api/v1/order?id=...` _(Authenticated)_
Returns sanitized order status and decrypted `deliveredItems` for the authorized owner or Master key.

### 8. `GET /api/v1/orders` _(Authenticated)_
Lists recent orders for the authenticated user (`?limit=20`). Internal `supplierCost` is strictly stripped.

### 9. `GET /api/v1/wallet` _(Authenticated)_
Returns wallet `balance`, `locked`, `available` (`USDT`), and recent ledger `history`.

### 10. `GET /api/v1/stats` _(Authenticated)_
Returns public storefront catalog totals (`categoriesCount`, `familiesCount`, `plansCount`) and scoped `account` summary when `userId` is bound or supplied.
