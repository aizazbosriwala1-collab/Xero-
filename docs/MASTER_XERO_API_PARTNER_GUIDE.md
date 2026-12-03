# MASTER XERO Partner API Guide

Version: `1.0.0`  
Key Format: `mx_live_<32_hex_chars>`  
API Reference: [`docs/MASTER_XERO_API_V1.md`](./MASTER_XERO_API_V1.md)  
Error Reference: [`docs/MASTER_XERO_ERROR_CODES.md`](./MASTER_XERO_ERROR_CODES.md)

## Overview

Verified partners and resellers integrate directly with the MASTER XERO catalog and instant delivery engine using a dedicated **MASTER XERO Partner API Key** (`mx_live_xxxxx`).

All partner requests execute through the MASTER XERO fulfillment engine with:
- A dedicated bound USDT wallet (`api_clients.user_id`)
- Unified retail catalog & real-time Loss-Proof Smart Pricing
- Idempotent order placement and AES-256-GCM encrypted credential storage
- Per-partner rate limits and real-time usage telemetry

---

## 1. Onboarding Checklist

1. **Partner Profile Creation**: A MASTER XERO Administrator generates your key via Telegram (`Admin -> 🔑 Partner API -> ➕ Generate Partner Key`) or `POST /api/admin/partners`.
2. **Wallet Funding**: Your Partner account is bound server-side to a dedicated `userId` and USDT wallet. Confirm balance via `GET /api/v1/wallet`.
3. **Catalog Sync**: Fetch `GET /api/v1/categories` and `GET /api/v1/products` to populate your storefront.
4. **Checkout Integration**: Always validate live pricing (`GET /api/v1/quote`) and pass a deterministic `idempotencyKey` + `expectedUnitPrice` on `POST /api/v1/order`.

---

## 2. Obtaining, Rotating & Revoking Keys

1. **Key Format**:
   ```text
   mx_live_8f4a9c2e1b7d6043a5e9c1d2f8b407e1
   ```
2. **One-Time Secret Display**:
   - The raw `mx_live_xxxxx` key is displayed **only once** upon generation or rotation.
   - MASTER XERO stores only the SHA-256 digest (`key_hash`) and a masked display prefix (`mx_live_8f4a9c...07e1`).
3. **Rotation (`🔄 Rotate API Key`)**:
   - Immediately invalidates the old key (`401 Unauthorized` on subsequent calls) and issues a fresh `mx_live_*` token.
   - Your bound wallet balance, ledger history, order history, and analytics remain intact.
4. **Revocation (`⛔ Revoke Key` / `✅ Activate Key`)**:
   - Disabled keys are rejected immediately with `HTTP 401`.

---

## 3. Authentication Headers

Send your key via `X-API-Key` (recommended) or `Authorization: Bearer`:

```http
GET /api/v1/wallet HTTP/1.1
Host: masterxero-production.up.railway.app
X-API-Key: mx_live_8f4a9c2e1b7d6043a5e9c1d2f8b407e1
Accept: application/json
```

> **Security Rule:** Never embed your `mx_live_*` key in browser client-side JavaScript or mobile app binaries. Always call MASTER XERO from your backend server.

---

## 4. Rate Limits, Backoff & Dashboard Telemetry

Each Partner API key has a configurable per-minute rate limit (`rate_limit_per_min`, default `120 req/min`).

Inspect response headers on every request:

| Header | Description |
| :--- | :--- |
| `X-RateLimit-Limit` | Maximum requests allowed in the current 60-second window |
| `X-RateLimit-Remaining` | Remaining requests before `429 Too Many Requests` |
| `X-RateLimit-Reset` | UTC epoch timestamp (seconds) when the window resets |

### Handling `429 Rate Limited`
If you receive `HTTP 429`, read `rateLimit.resetEpochSeconds` (or `X-RateLimit-Reset`) and wait until `resetEpochSeconds - Math.floor(Date.now() / 1000) + 1` seconds before retrying.

### Partner Usage Telemetry (`GET /api/v1/stats`)
Partners can inspect their live metrics at any time:
- `requestsToday` / `totalRequests`
- `ordersToday` / `totalOrders`
- `revenueTodayUsdt` / `totalRevenueUsdt`
- `rateLimitPerMin`, `isActive`, `keyPrefix`

---

## 5. End-to-End Purchase Workflow

### Step 1: Check Wallet Balance & Partner Stats
```bash
curl -s -H "X-API-Key: mx_live_xxxxx" \
  https://masterxero-production.up.railway.app/api/v1/stats
```

### Step 2: Browse Product Families or Search
```bash
curl -s -H "X-API-Key: mx_live_xxxxx" \
  "https://masterxero-production.up.railway.app/api/v1/search?q=Muse"
```

### Step 3: Request a Live Quote
```bash
curl -s -H "X-API-Key: mx_live_xxxxx" \
  "https://masterxero-production.up.railway.app/api/v1/quote?productId=sp_muse_1b&quantity=1"
```

### Step 4: Place Order (with Idempotency & Price Lock)
```bash
curl -s -X POST https://masterxero-production.up.railway.app/api/v1/order \
  -H "Content-Type: application/json" \
  -H "X-API-Key: mx_live_xxxxx" \
  -d '{
    "productId": "sp_muse_1b",
    "quantity": 1,
    "expectedUnitPrice": "2.50",
    "idempotencyKey": "partner_order_10001"
  }'
```

### Step 5: Retrieve Order & Credentials
If `status` is `PENDING` / `PROCESSING` (for async supplier deliveries), poll `GET /api/v1/order/{id}` with exponential backoff (e.g. `2s -> 4s -> 8s`):

```bash
curl -s -H "X-API-Key: mx_live_xxxxx" \
  https://masterxero-production.up.railway.app/api/v1/order/ord_1764648000_ab12c
```
