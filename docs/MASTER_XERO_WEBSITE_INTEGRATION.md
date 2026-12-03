# MASTER XERO Website Integration Guide

Version: `1.0.0`  
Gateway: `/api/v1`  
Integration Kit: [`docs/examples/README.md`](./examples/README.md)  
OpenAPI Spec: [`docs/openapi/master-xero-v1.yaml`](./openapi/master-xero-v1.yaml)

## 1. Golden Rule

> **NEVER connect the Website directly to upstream suppliers.**  
> The Website communicates **only** with `MASTER XERO API V1` (`/api/v1/*`).

This guarantees that the Website and Telegram Bot always share:
- Identical V3 Categories and Product Families
- Real-time Loss-Proof Smart Pricing
- Unified Customer Wallet Balances & Ledger History
- Multi-Supplier Failover & AES-256-GCM Credential Encryption

---

## 2. Integration Patterns (Official Website vs. Reseller Storefront)

| Architecture Pattern | Auth Key Used | User Account Model | Recommended Stack |
| :--- | :--- | :--- | :--- |
| **Official Website (Multi-User BFF)** | `MASTER_XERO_API_KEY` | Website server authenticates the end user and passes `userId` / `X-User-Id` per request | Next.js App Router, Node/Express BFF, Laravel backend |
| **Partner / Reseller Storefront** | `mx_live_xxxxx` | Bound to a single Partner reseller USDT balance (`api_clients.user_id`); your site manages customer payments locally | Next.js, Laravel, PHP, Node.js, Flutter backend |

- **Public Storefront Pages** (Home, Category Grid, Family Modal, Search, Live Quote) consume:
  - `GET /api/v1/categories`
  - `GET /api/v1/products?categoryId=...&page=1`
  - `GET /api/v1/products?family=muse_ai`
  - `GET /api/v1/product/:id`
  - `GET /api/v1/search?q=...`
  - `GET /api/v1/quote?productId=...&quantity=1`
- **Authenticated Pages** (Checkout, My Orders, Order Credentials, Wallet) send `X-API-Key` from your **server-side** proxy route:
  - `POST /api/v1/order`
  - `GET /api/v1/order/:id`
  - `GET /api/v1/orders`
  - `GET /api/v1/wallet`
  - `GET /api/v1/stats`

---

## 3. Storefront UI Data Flow

### A. Landing Page & Category Navigation
Fetch `GET /api/v1/categories` to render the 9 primary category cards with live `familyCount` and `planCount` badges:

```ts
const res = await fetch(`${API_BASE}/api/v1/categories`);
const { categories, totalFamilies, totalPlans } = await res.json();
```

### B. Product Family Grid (No Flat SKU Clutter)
Fetch `GET /api/v1/products?categoryId=cat_ai-tools&page=1&pageSize=20`:
- Render each item in `families` as a **Brand Family Card** showing:
  - `family.iconEmoji` + `family.familyName` (e.g. `🧠 Muse AI`)
  - `family.planCount` Plans badge (e.g. `8 Plans`)
  - Starting price: `From $${family.minPrice} USDT`

### C. Family Plan Selector & Plan Details
When a visitor clicks a Family Card (`familyKey`) or deep-links to a plan (`productId`), call `GET /api/v1/product/:id` (or `GET /api/v1/products?family=<familyKey>`):
- Render the ordered tier plans (`🥉 1 Billion Tokens`, `🥈 2 Billion Tokens`, `🥇 5 Billion Tokens`, `💎 10 Billion Tokens`, `👑 30 Billion Tokens`).
- If `plan.requiresEmail === true`, require an email address input on the checkout form.

### D. Real-Time Price & Stock Quote
Before submitting an order, call `GET /api/v1/quote?productId=${plan.id}&quantity=${qty}` to confirm `inStock: true` and capture `unitPrice` as `expectedUnitPrice`.

### E. Instant Order Execution (Server-Side BFF Route)
```ts
const orderRes = await fetch(`${API_BASE}/api/v1/order`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-API-Key': process.env.MASTER_XERO_API_KEY!,
  },
  body: JSON.stringify({
    userId: session.userId, // omit when using mx_live_xxxxx Partner key
    productId: selectedPlanId,
    quantity,
    customerEmail,
    idempotencyKey: `web_${session.userId}_${checkoutToken}`,
    expectedUnitPrice: quotedUnitPrice,
  }),
});
```

### F. Handling Price Movements & Async Fulfillment
- If supplier cost changed between quote and checkout, `POST /api/v1/order` rejects safely with `HTTP 400` and message `"Product price has updated from X USDT to Y USDT..."` before any wallet debit. Re-fetch `/quote` and prompt the user to confirm.
- If `order.status` is `PENDING`, `PROCESSING`, or `PENDING_INVITE`, poll `GET /api/v1/order/${orderId}` until `COMPLETED` (credentials in `deliveredItems`) or `FAILED` (funds automatically unlocked).

---

## 4. Ready-to-Use Code Examples

See [`docs/examples/README.md`](./examples/README.md) for complete starter code in:
- Node.js (`examples/nodejs/`)
- Next.js BFF + Client (`examples/nextjs/`)
- React Storefront (`examples/react/`)
- PHP (`examples/php/`)
- Laravel (`examples/laravel/`)
- Flutter (`examples/flutter/`)
