# MASTER XERO Website Integration Guide

Version: `1.0.0`  
Gateway: `/api/v1`

## 1. Golden Rule

> **NEVER connect the Website directly to upstream suppliers.**  
> The Website communicates **only** with `MASTER XERO API V1` (`/api/v1/*`).

This guarantees that the Website and Telegram Bot always share:
- Identical V3 Categories and Product Families
- Real-time Loss-Proof Smart Pricing
- Unified Customer Wallet Balances & Ledger History
- Multi-Supplier Failover & Credential Encryption

---

## 2. Website Architecture Pattern

For maximum security, use a **Next.js / Node BFF (Backend-For-Frontend)** or use a dedicated Partner API Key (`mx_live_xxxxx`) created for the Website in the Admin Partner API Dashboard:

- **Public Storefront Pages** (Home, Category Grid, Family Modal, Search, Live Quote) consume:
  - `GET /api/v1/categories`
  - `GET /api/v1/products?categoryId=...&page=1`
  - `GET /api/v1/products?family=muse_ai`
  - `GET /api/v1/product/:id`
  - `GET /api/v1/search?q=...`
  - `GET /api/v1/quote?productId=...&quantity=1`
- **Authenticated Customer Pages** (Checkout, My Orders, Order Credentials, Wallet) send `X-API-Key` from your Website server along with the authenticated user's ID (`userId` or bound partner account):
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
- If `plan.requiresEmail === true`, display an email input field on the checkout form.

### D. Real-Time Price & Stock Quote
Before submitting an order, call `GET /api/v1/quote?productId=${plan.id}&quantity=${qty}` to confirm `inStock: true` and display the exact `totalPrice` in `USDT`.

### E. Instant Order Execution
Submit `POST /api/v1/order` from your server route:

```ts
const orderRes = await fetch(`${API_BASE}/api/v1/order`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-API-Key': process.env.MASTER_XERO_API_KEY!,
  },
  body: JSON.stringify({
    userId: session.userId,
    productId: selectedPlanId,
    quantity,
    customerEmail,
    idempotencyKey: `web_${session.userId}_${checkoutToken}`,
    expectedUnitPrice: quotedUnitPrice,
  }),
});
```
