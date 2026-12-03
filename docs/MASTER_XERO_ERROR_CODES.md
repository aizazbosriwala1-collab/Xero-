# MASTER XERO API V1 — Complete Error & Status Code Reference

Version: `1.0.0`  
Applies To: `/api/v1/*`

All error responses from `MASTER XERO API V1` return standard JSON with `"ok": false` and a human-readable `"error"` message:

```json
{
  "ok": false,
  "error": "Descriptive error message explaining what failed and how to recover."
}
```

---

## 1. HTTP Status Code Matrix

| HTTP Status | Category | Meaning in MASTER XERO API V1 | Safe to Retry? |
| :---: | :--- | :--- | :--- |
| **`200 OK`** | Success | Request succeeded (`"ok": true`). | — |
| **`204 No Content`** | CORS Preflight | `OPTIONS` preflight succeeded. | — |
| **`400 Bad Request`** | Validation / Business Rule | Missing parameters, invalid email/quantity, price changed, out of stock, or insufficient wallet balance. | Only after fixing input / refreshing quote or balance |
| **`401 Unauthorized`** | Authentication | Missing, invalid, rotated, or revoked `X-API-Key` / `Bearer` token. | No — verify active `mx_live_*` key |
| **`403 Forbidden`** | Authorization | Authenticated partner lacks required scope permission or attempted to inspect another user's order. | No |
| **`404 Not Found`** | Resource Missing | Product ID, `familyKey`, or `orderId` does not exist or is currently hidden/frozen by Loss Protection. | No — refresh catalog |
| **`409 Conflict`** | Idempotency Ownership Conflict | Same `idempotencyKey` re-submitted by the owning user replays the original order (`200 OK`); if submitted by a *different* user, returns `HTTP 409` with `"Access denied: Idempotency key belongs to another customer."` | Yes (for same user with same key) |
| **`400` Validation Error** | Input Schema | Invalid `quantity` (`1..50`), malformed `customerEmail`, bad `expectedUnitPrice`, `idempotencyKey > 128` chars, malformed JSON body, or search `q > 120` chars. | No — fix payload |
| **`429 Too Many Requests`** | Rate Limit | Partner exceeded `rate_limit_per_min` requests in the current 60-second UTC window. | Yes — wait until `X-RateLimit-Reset` |
| **`500 Internal Server Error`** | Unexpected Fault | Unhandled database or internal exception. | Yes — retry with exponential backoff & same `idempotencyKey` |
| **`503 Service Unavailable`** | Safety / Config Gate | Production server has not yet configured authentication or DB readiness check failed. | Yes — after service readiness |

---

## 2. Detailed Error Scenarios & Payloads

### 2.1 `401 Unauthorized`
Returned when:
- No `X-API-Key` or `Authorization: Bearer` header is supplied on an authenticated endpoint (`POST /api/v1/order`, `GET /api/v1/order/:id`, `GET /api/v1/orders`, `GET /api/v1/wallet`, `GET /api/v1/stats`).
- An invalid, rotated, or revoked `mx_live_xxxxx` key is sent on **any** `/api/v1/*` endpoint (including public endpoints).

```json
{
  "ok": false,
  "error": "Unauthorized: invalid or revoked MASTER XERO API key."
}
```

### 2.2 `403 Forbidden`
Returned when a Partner API key (`CLIENT` mode) lacks the required scope permission or requests `GET /api/v1/order/:id` for an order placed by a different `userId`:

```json
{
  "ok": false,
  "error": "Forbidden: you cannot inspect another user order."
}
```

### 2.3 `404 Not Found`
Returned when a product, family, or order ID is missing, hidden, or automatically frozen by the Smart Pricing Loss Protection engine:

- `GET /api/v1/products?family=unknown`:
  ```json
  { "ok": false, "error": "Product family not found." }
  ```
- `GET /api/v1/product/:id` or `GET /api/v1/quote`:
  ```json
  { "ok": false, "error": "Product not found or currently unavailable." }
  ```
- `GET /api/v1/order/:id`:
  ```json
  { "ok": false, "error": "Order ord_12345 not found." }
  ```

### 2.4 `409` / Duplicate Request & Idempotency Behavior
MASTER XERO enforces strict idempotency on `POST /api/v1/order` via `idempotencyKey`:
- **Same Partner / Same User**: Re-submitting the exact same `idempotencyKey` does **not** double-charge the wallet or create a second order; it safely returns `200 OK` with the existing order and decrypted `deliveredItems`.
- **Cross-User Collision**: If another user attempts to reuse an existing `idempotencyKey`:
  ```json
  {
    "ok": false,
    "error": "Access denied: Idempotency key belongs to another customer."
  }
  ```

### 2.5 `400` Validation Errors
Input validation errors return `HTTP 400` with exact field guidance:

| Endpoint | Trigger Condition | Exact Error Message |
| :--- | :--- | :--- |
| `GET /api/v1/search` | `q.length > 120` | `"Search query must be 120 characters or fewer."` |
| `GET /api/v1/quote` | Missing `productId` | `"productId query parameter is required."` |
| `POST /api/v1/order` | Malformed JSON body | `"Malformed JSON request body."` |
| `POST /api/v1/order` | Missing `productId` | `"productId is required."` |
| `POST /api/v1/order` | `quantity < 1` or `> 50` | `"quantity must be an integer between 1 and 50."` |
| `POST /api/v1/order` | Bad `customerEmail` | `"Invalid customerEmail format."` |
| `POST /api/v1/order` | Bad `expectedUnitPrice` | `"Invalid expectedUnitPrice format."` / `"expectedUnitPrice must be a positive number."` |
| `POST /api/v1/order` | `idempotencyKey > 128` chars | `"idempotencyKey must be a string of 128 characters or fewer."` |
| `POST /api/v1/order` | Product requires email but omitted | `"A valid email address is required for this product delivery/invite."` |
| `POST /api/v1/order` | Master key without `userId` | `"userId is required for order placement."` |

### 2.6 `429 Rate Limited`
Returned when a Partner API key exceeds its configured `rate_limit_per_min`:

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

## 3. Wallet, Order & Supplier Failover Situations

### 3.1 Wallet Errors
- **Insufficient Available Funds**:
  ```json
  {
    "ok": false,
    "error": "Insufficient wallet balance. Total: 9.90 USDT, Available: 5.00 USDT. Please Add Funds first."
  }
  ```
  - **Guarantee**: Checked before any `LOCK` or `DEBIT` ledger entry is created.

### 3.2 Price Protection Mismatch (`expectedUnitPrice`)
If you pass `expectedUnitPrice: "2.50"` in `POST /api/v1/order` and the retail price updated before checkout:
```json
{
  "ok": false,
  "error": "Product price has updated from 2.50 USDT to 2.85 USDT. Please review the updated price and confirm again."
}
```
- **Recovery**: Call `GET /api/v1/quote` to display the new price to your customer before re-submitting.

### 3.3 Stock & Loss-Protection Freeze Errors
- Out of stock or frozen product:
  ```json
  {
    "ok": false,
    "error": "This product is currently unavailable or out of stock."
  }
  ```
- Partial stock shortage:
  ```json
  {
    "ok": false,
    "error": "Insufficient stock. Only 3 available."
  }
  ```

### 3.4 Fulfillment Failover & Async Delivery (Transparent to Caller)
When `POST /api/v1/order` executes:
1. Wallet funds are atomically moved to `locked_balance` (`LOCK`).
2. MASTER XERO fulfills the order internally with automatic backup routing.
3. **Automatic Failover**: If an upstream fulfillment channel times out or is temporarily unavailable, MASTER XERO automatically retries via backup fulfillment capacity in real time—without exposing internal errors or charging extra.
4. **Total Upstream Outage**:
   - MASTER XERO automatically executes an atomic wallet `UNLOCK` (restoring 100% of the locked USDT to `available` balance) and marks the order `FAILED`.
   - The caller never loses funds on a failed order.
5. **Async / Pending Delivery (`PENDING`, `PROCESSING`, or `PENDING_INVITE`)**:
   - Some digital products (e.g., email invites or activation-queue items) initially return `status: "PROCESSING"`, `"PENDING"`, or `"PENDING_INVITE"`.
   - Once background delivery completes, the order transitions to `COMPLETED` and `GET /api/v1/order/:id` returns the decrypted `deliveredItems`.
