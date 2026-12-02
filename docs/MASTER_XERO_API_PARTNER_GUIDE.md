# MASTER XERO Partner API Guide

Version: `1.0.0`  
Key Format: `mx_live_<32_hex_chars>`

## Overview

Verified partners and resellers can integrate directly with the MASTER XERO catalog and instant delivery engine using a dedicated **MASTER XERO Partner API Key** (`mx_live_xxxxx`).

All partner requests are routed through the MASTER XERO Core Backend and Multi-Supplier Router (`AiToolShop`, `NyStore`, `Cuppon'sHub`, `ZFour`, `AIVault Hub`) while maintaining a single unified USDT wallet and product catalog.

---

## 1. Obtaining & Managing Your Partner API Key

1. **Issuance**: A MASTER XERO Administrator generates your partner profile in the **🔑 Partner API Dashboard** (Telegram Admin Control Center -> `🔑 Partner API` or `POST /api/admin/partners`).
2. **Key Format**:
   ```text
   mx_live_8f4a9c2e1b7d6043a5e9c1d2f8b407e1
   ```
3. **One-Time Display & Hashing**:
   - The full `mx_live_xxxxx` key is displayed **only once** upon generation or rotation.
   - MASTER XERO stores only the SHA-256 digest (`key_hash`) and a masked display prefix (`mx_live_8f4a9c...07e1`).
4. **Key Rotation & Revocation**:
   - **Rotation**: Admins can rotate a partner key at any time (`🔄 Rotate API Key`). The old key is invalidated immediately, while your bound wallet balance, order history, and analytics are preserved.
   - **Revocation**: Compromised or paused keys can be revoked (`⛔ Revoke Key`) and reactivated (`✅ Activate Key`) in real time.

---

## 2. Authentication Headers

Pass your Partner API key on every request using either `X-API-Key` (recommended) or `Authorization: Bearer`:

```http
GET /api/v1/wallet HTTP/1.1
Host: your-master-xero-domain.com
X-API-Key: mx_live_8f4a9c2e1b7d6043a5e9c1d2f8b407e1
Accept: application/json
```

---

## 3. Rate Limits & Best Practices

Each Partner API key has a configurable per-minute rate limit (`rate_limit_per_min`, default `120 req/min`).

Inspect the response headers on every call:

| Header | Description |
| :--- | :--- |
| `X-RateLimit-Limit` | Maximum requests per 60-second window |
| `X-RateLimit-Remaining` | Remaining requests in the current window |
| `X-RateLimit-Reset` | UTC epoch timestamp (seconds) when the window resets |

- **Caching Catalog Reads**: Cache `GET /api/v1/categories` and `GET /api/v1/products` for 30–60 seconds on your storefront, and call `GET /api/v1/quote?productId=...&quantity=...` right before checkout.
- **Idempotent Ordering**: Always supply a deterministic `idempotencyKey` in `POST /api/v1/order` so network retries never double-order.

---

## 4. End-to-End Purchase Workflow

### Step 1: Check Wallet Balance & Partner Stats
```bash
curl -s -H "X-API-Key: mx_live_xxxxx" \
  https://your-domain.com/api/v1/stats
```

### Step 2: Browse Product Families or Search
```bash
curl -s -H "X-API-Key: mx_live_xxxxx" \
  "https://your-domain.com/api/v1/search?q=Muse"
```

### Step 3: Request a Live Quote
```bash
curl -s -H "X-API-Key: mx_live_xxxxx" \
  "https://your-domain.com/api/v1/quote?productId=sp_muse_1b&quantity=1"
```

### Step 4: Place Order
```bash
curl -s -X POST https://your-domain.com/api/v1/order \
  -H "Content-Type: application/json" \
  -H "X-API-Key: mx_live_xxxxx" \
  -d '{
    "productId": "sp_muse_1b",
    "quantity": 1,
    "idempotencyKey": "partner_order_10001"
  }'
```

### Step 5: Retrieve Order & Credentials
```bash
curl -s -H "X-API-Key: mx_live_xxxxx" \
  https://your-domain.com/api/v1/order/ORD-123456
```
