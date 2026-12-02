# MASTER XERO Changelog

## [3.0.1] – 2026-12-02 — Documentation Ecosystem & Website Integration Readiness

### Added
- **OpenAPI 3.0.3 Specification (`docs/openapi/master-xero-v1.yaml`)**: Full schema coverage for all `/api/v1/*` routes, parameters, authentication schemes, rate-limit headers, request/response models, and error examples.
- **Postman Collection (`docs/postman/master-xero-v1.postman_collection.json`)**: Ready-to-import collection covering Public Catalog, Categories, Search, Quotes, Orders, Wallet, Stats, Partner vs. Master Auth, and Rate Limit testing scripts.
- **Developer Portal (`docs/portal/*`)**: Complete 17-page markdown portal for `developers.masterxero.com`.
- **Website Integration Kit (`docs/examples/*`)**: Complete examples for Node.js, Next.js, React, PHP, Laravel, and Flutter covering Auth, Products, Search, Quotes, Order Creation, Wallet Lookup, and Order Tracking.
- **SDK Starter Specifications (`docs/sdk/*`)**: Architecture and model specs for future Node.js, PHP, Flutter, and Python SDKs.
- **Error Reference (`docs/MASTER_XERO_ERROR_CODES.md`)**: Complete HTTP status, idempotency, supplier failover, wallet, and order error matrix.
- **Website Readiness Certification (`docs/WEBSITE_READINESS_CERTIFICATION.md`)**: Formal audit certifying third-party storefront build readiness on `/api/v1/*`.

### Improved
- Updated `MASTER_XERO_API_V1.md`, `MASTER_XERO_API_PARTNER_GUIDE.md`, `MASTER_XERO_ARCHITECTURE.md`, and `MASTER_XERO_WEBSITE_INTEGRATION.md` with parameter matrices, fail-closed auth rules, migration `012` parity details, and retry/backoff patterns.

---

## [3.0.0] – 2026-12-01 — Adam22 Final Platform Ecosystem Phase

### Added
- **MASTER XERO API V1 Completion (`/api/v1/*`)**:
  - Completed full endpoint suite: `GET /api/v1/products`, `GET /api/v1/categories`, `GET /api/v1/search`, `GET /api/v1/product/:id` (and `/api/v1/products/:id`), `GET /api/v1/quote`, `POST /api/v1/order`, `GET /api/v1/order/:id`, `GET /api/v1/orders`, `GET /api/v1/wallet`, and `GET /api/v1/stats`.
  - Added Website-ready CORS middleware and zero-supplier-leakage DTO sanitization.
- **Partner API System (`partnerApiService`)**:
  - Live Partner API key generation (`mx_live_xxxxx`) with SHA-256 storage and masked prefixes.
  - One-click key rotation, instant revocation/reactivation, and per-partner configurable rate limits (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, HTTP `429` enforcement).
  - Automatic daily and all-time partner usage analytics (`requestsToday`, `totalRequests`, `ordersToday`, `totalOrders`, `revenueTodayUsdt`, `totalRevenueUsdt`).
  - Migration `012_partner_api_schema_sync.sql` + runtime `ensureSchemaColumns()` parity safeguard.
- **Admin Partner API Dashboard (`🔑 Partner API` & `/api/admin/partners`)**:
  - Interactive Telegram Admin dashboard (`adm:api`) and REST endpoints displaying Partner Name, masked API Key, Active Status, Requests Today, Orders Today, Revenue, Rate Limit, and Usage Statistics.
- **Auto Channel Intelligence (`PRICE_CHANGED`)**:
  - Added `PRICE_CHANGED` event type to `ChannelAnnouncerService` with configurable toggle (`adm:ch_ann_pc`) so channel subscribers receive automated alerts on New Product, New Plan, Price Changed, New Category, and XERO Exclusive launches.

---

## [2.9.0] – 2026-12-01 — Loss-Proof Smart Pricing Command Center

### Added
- **3 Smart Pricing Modes**: `GLOBAL` (`supplier_cost + global_markup`), `DYNAMIC_OVERRIDE` (`supplier_cost + global_markup + adjustment`), and `FIXED_PRICE`.
- **Automatic Loss Protection**: Evaluates supplier cost changes across all 5 suppliers (`AiToolShop`, `NyStore`, `Cuppon'sHub`, `ZFour`, `AIVault Hub`) on every sync; automatically freezes or hides any product where `supplier_cost >= current_sell` and dispatches `⚠ PRICE CHANGE DETECTED` alerts to Admins.
- **Smart Pricing Command Center UI**: Admin product search, frozen product filter, and one-tap pricing mode switching.

---

## [2.8.0] – 2026-12-01 — Master Xero V3 Premium Experience & 5-Supplier Ecosystem

### Added
- **Product Family System & 9 V3 Categories**: Grouped 500+ mirrored products into brand families (`📦 Muse AI ▸ N Plans`) with ordered tier badges (`🥉`, `🥈`, `🥇`, `💎`, `👑`).
- **5-Supplier Live Ecosystem**: `AiToolShop`, `NyStore`, `Cuppon'sHub`, `ZFour`, and `AIVault Hub` with Supplier Intelligence search (`🧠 Supplier Intelligence`) and automated failover routing.
