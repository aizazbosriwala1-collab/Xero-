# MASTER XERO Developer Portal (`developers.masterxero.com`)

Welcome to the official **MASTER XERO Developer Portal** content repository. This guide contains all 17 documentation sections for `developers.masterxero.com`.

---

## Table of Contents

1. [Introduction](#1-introduction)
2. [Authentication](#2-authentication)
3. [Quick Start](#3-quick-start)
4. [Products API](#4-products-api)
5. [Categories API](#5-categories-api)
6. [Search API](#6-search-api)
7. [Quote API](#7-quote-api)
8. [Order API](#8-order-api)
9. [Wallet API](#9-wallet-api)
10. [Stats API](#10-stats-api)
11. [Partner API](#11-partner-api)
12. [Rate Limits](#12-rate-limits)
13. [Error Codes](#13-error-codes)
14. [Best Practices](#14-best-practices)
15. [Security Guidelines](#15-security-guidelines)
16. [FAQ](#16-faq)
17. [Changelog](#17-changelog)

---

## 1. Introduction

**MASTER XERO API V1** (`/api/v1/*`) is the single gateway powering the MASTER XERO digital commerce ecosystem. Whether you are building the Official Website, a Reseller Partner Storefront, or a Mobile App, you interact with one unified REST API backed by:
- **500+ Digital Products** organized into clean **Product Families** (`Muse AI`, `ChatGPT`, `Claude`, `Gemini`, `Canva`, `CapCut`, `Spotify`, `Netflix`, etc.) and **9 V3 Categories**.
- **Loss-Proof Smart Pricing** in `USDT`.
- **Multi-Supplier Intelligence & Automatic Failover** across 5 live suppliers (`AiToolShop`, `NyStore`, `Cuppon'sHub`, `ZFour`, `AIVault Hub`) with zero supplier metadata leakage.
- **Atomic Double-Entry Wallet & AES-256-GCM Credential Vault**.

---

## 2. Authentication

MASTER XERO API V1 supports two authentication modes via `X-API-Key` or `Authorization: Bearer`:

### A. Partner API Key (`mx_live_xxxxx`)
Issued to verified resellers and partner storefronts from the **🔑 Partner API Dashboard**.
```http
X-API-Key: mx_live_8f4a9c2e1b7d6043a5e9c1d2f8b407e1
```
- Automatically binds every order and wallet lookup to the partner's dedicated USDT wallet (`api_clients.user_id`).
- Emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers on every response.

### B. Master Website Key (`MASTER_XERO_API_KEY`)
Used exclusively by the Official Website Backend-For-Frontend (BFF). Requires passing the end customer's `userId` in the request body, query string, or `X-User-Id` header.

---

## 3. Quick Start

Fetch categories, request a live quote, and place an idempotent order in under 60 seconds:

```bash
# 1. Browse Categories (Public or Authenticated)
curl -s https://api.masterxero.com/api/v1/categories

# 2. Search Product Families for "Muse"
curl -s "https://api.masterxero.com/api/v1/search?q=muse"

# 3. Get Live Price & Stock Quote
curl -s "https://api.masterxero.com/api/v1/quote?productId=sp_muse_1b&quantity=1"

# 4. Place Authenticated Order
curl -s -X POST https://api.masterxero.com/api/v1/order \
  -H "Content-Type: application/json" \
  -H "X-API-Key: mx_live_your_key_here" \
  -d '{
    "productId": "sp_muse_1b",
    "quantity": 1,
    "expectedUnitPrice": "2.50",
    "idempotencyKey": "quickstart_ord_001"
  }'
```

---

## 4. Products API

### `GET /api/v1/products`
Returns paginated **Product Families** with ordered tier plans (`🥉`, `🥈`, `🥇`, `💎`, `👑`).
- Query params: `categoryId`, `family` (single family lookup), `featured=true`, `flat=true`, `page` (default `1`), `pageSize` (default `20`, max `100`).

### `GET /api/v1/product/:id`
*(Aliases: `GET /api/v1/products/:id`, `GET /api/v1/product?id=...`)*  
Returns a single plan (`product`) plus its parent `family` and sibling tier plans so your product detail page can render a plan switcher without a second request.

---

## 5. Categories API

### `GET /api/v1/categories`
Returns all 9 V3 categories (`cat_ai-tools`, `cat_streaming`, `cat_design`, `cat_vpn-security`, `cat_social-media`, `cat_courses`, `cat_productivity`, `cat_email-services`, `cat_xero-exclusive`) with live `familyCount`, `planCount`, `totalFamilies`, and `totalPlans`.

---

## 6. Search API

### `GET /api/v1/search?q=<keyword>`
Performs sub-5ms indexed search across all active product families and plans.
- Query params: `q` (or `query`, max 120 chars), `categoryId`, `page`, `pageSize` (max `50`).
- Ranks exact brand matches first, prefix matches second, and multi-plan families third.

---

## 7. Quote API

### `GET /api/v1/quote?productId=<id>&quantity=<1..50>`
Calculates exact retail USDT `unitPrice`, `totalPrice`, `inStock` boolean, `stock`, `isUnlimited`, and `requiresEmail`. Always call `/quote` immediately prior to checkout and pass `quote.unitPrice` as `expectedUnitPrice` to `POST /api/v1/order`.

---

## 8. Order API

### `POST /api/v1/order` *(Authenticated)*
Executes an atomic purchase:
1. Checks idempotency (`idempotencyKey`).
2. Verifies stock, `requiresEmail`, and `expectedUnitPrice`.
3. Locks USDT funds (`LOCK`), routes fulfillment across primary/backup suppliers, encrypts credentials (`AES-256-GCM`), debits wallet (`DEBIT`), or unlocks funds (`UNLOCK`) if all suppliers fail.

### `GET /api/v1/order/:id` *(Authenticated)*
Returns order status (`PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`, `REFUNDED`) and decrypted `deliveredItems`.

### `GET /api/v1/orders` *(Authenticated)*
Returns recent orders (`?limit=20`, max `50`) for the authenticated partner or customer.

---

## 9. Wallet API

### `GET /api/v1/wallet` *(Authenticated)*
Returns real-time `USDT` balances (`balance`, `locked`, `available`) and recent double-entry ledger transactions (`CREDIT`, `LOCK`, `DEBIT`, `UNLOCK`).

---

## 10. Stats API

### `GET /api/v1/stats` *(Authenticated)*
Returns:
- `store`: `categoriesCount`, `familiesCount`, `plansCount`
- `account`: `userId`, `walletBalanceUsdt`, `walletAvailableUsdt`, `ordersCount`
- `partner` *(when using `mx_live_xxxxx`)*: `partnerId`, `partnerName`, `keyPrefix`, `isActive`, `rateLimitPerMin`, `requestsToday`, `totalRequests`, `ordersToday`, `totalOrders`, `revenueTodayUsdt`, `totalRevenueUsdt`

---

## 11. Partner API

Partner keys (`mx_live_<32_hex>`) are managed in the **🔑 Partner API Dashboard** (`adm:api` in Telegram or `/api/admin/partners` via Admin REST):
- **One-Time Generation**: Raw key shown once; stored as SHA-256 `key_hash`.
- **Instant Rotation**: `POST /api/admin/partners/:id/rotate` issues a new key while preserving wallet balance and analytics.
- **Instant Revocation**: `POST /api/admin/partners/:id/status` toggles `isActive`.
- **Dynamic Quota**: `POST /api/admin/partners/:id/rate-limit` adjusts `rateLimitPerMin` (`1..10000`).

---

## 12. Rate Limits

Every Partner API response includes:
- `X-RateLimit-Limit`: Per-minute quota (default `120`)
- `X-RateLimit-Remaining`: Remaining calls in the current minute
- `X-RateLimit-Reset`: UTC epoch seconds when the quota resets

Exceeding the quota returns `HTTP 429 Too Many Requests` with `{ ok: false, error, rateLimit: { limit, remaining: 0, resetEpochSeconds } }`.

---

## 13. Error Codes

See [`docs/MASTER_XERO_ERROR_CODES.md`](../MASTER_XERO_ERROR_CODES.md) for the full matrix (`400`, `401`, `403`, `404`, `409`/Idempotency, `422`, `429`, `500`, `503`).

---

## 14. Best Practices

1. **Cache Public Catalog Reads**: Cache `/api/v1/categories` and `/api/v1/products` for 30–60 seconds on your server.
2. **Always Quote Before Order**: Call `/api/v1/quote` at checkout and pass `expectedUnitPrice` into `POST /api/v1/order`.
3. **Use Deterministic Idempotency Keys**: Format keys like `partner_<your_internal_order_id>` so network timeouts can be safely retried without double-charging.
4. **Poll Pending Orders Gracefully**: If an order returns `status: "PROCESSING"` or `"PENDING"`, poll `GET /api/v1/order/:id` every 3–5 seconds with backoff.

---

## 15. Security Guidelines

- **Server-Side Only**: Never expose `mx_live_xxxxx` or `MASTER_XERO_API_KEY` in client-side browser code, React bundles, or mobile APKs/IPAs.
- **Rotate Keys Periodically**: Rotate Partner API keys every 90 days or immediately upon suspected exposure.
- **Protect Delivered Credentials**: `deliveredItems` contain live digital product accounts/keys; transmit only over HTTPS and encrypt at rest in your database.

---

## 16. FAQ

- **Q: Do I need accounts with AiToolShop, NyStore, Cuppon'sHub, ZFour, or AIVault Hub?**  
  **A:** No. MASTER XERO handles all upstream supplier balances, routing, and automatic failover internally. You only fund your single MASTER XERO USDT wallet.
- **Q: What happens if a supplier is out of stock or fails during checkout?**  
  **A:** MASTER XERO automatically fails over to backup suppliers. If all suppliers fail, your locked wallet funds are unlocked immediately (`0.00 USDT` charged).
- **Q: Why did a product disappear from `/api/v1/products`?**  
  **A:** Either stock reached `0` or the **Smart Pricing Loss Protection** engine automatically froze the product because upstream supplier cost rose above retail selling price.

---

## 17. Changelog

See [`docs/CHANGELOG.md`](../CHANGELOG.md) for the complete release history (`v2.8.0` -> `v2.9.0` -> `v3.0.0` -> `v3.0.1`).
