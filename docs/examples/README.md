# MASTER XERO Website Integration Kit (`docs/examples/`)

Complete, copy-paste-ready integration kits for building storefronts and partner backends on top of **MASTER XERO API V1** (`/api/v1/*`) with zero direct supplier coupling.

Every integration kit demonstrates all 7 core workflows:
1. **Authentication** (`X-API-Key: mx_live_xxxxx` or `Authorization: Bearer`)
2. **Fetching Products & Categories** (`GET /api/v1/categories`, `GET /api/v1/products`, `GET /api/v1/product/:id`)
3. **Search** (`GET /api/v1/search?q=...`)
4. **Live Quotes** (`GET /api/v1/quote?productId=...&quantity=...`)
5. **Order Creation** (`POST /api/v1/order` with `idempotencyKey` and `expectedUnitPrice`)
6. **Wallet Lookup** (`GET /api/v1/wallet` and `GET /api/v1/stats`)
7. **Order Tracking & Credential Retrieval** (`GET /api/v1/order/:id` and `GET /api/v1/orders`)

---

## Directory Index

| Technology | File Path | Description |
| :--- | :--- | :--- |
| **Node.js / TypeScript** | [`docs/examples/nodejs/master_xero_client.ts`](./nodejs/master_xero_client.ts) | Full Node.js 18+ `fetch` client with rate-limit inspection, quote, idempotent purchase, wallet, and polling |
| **Next.js (App Router BFF)** | [`docs/examples/nextjs/route.ts`](./nextjs/route.ts) | Next.js Server Route Handlers (`/api/store/*`) keeping `mx_live_*` / `MASTER_XERO_API_KEY` strictly server-side |
| **React Storefront** | [`docs/examples/react/MasterXeroStorefront.tsx`](./react/MasterXeroStorefront.tsx) | React storefront component consuming Product Families, Search, Live Quote, Checkout, Wallet, and Order Tracking |
| **PHP (cURL)** | [`docs/examples/php/MasterXeroClient.php`](./php/MasterXeroClient.php) | Standalone PHP 8+ client class covering all 7 workflows |
| **Laravel (Http Facade)** | [`docs/examples/laravel/MasterXeroService.php`](./laravel/MasterXeroService.php) | Laravel Service & Controller integration using `Illuminate\Support\Facades\Http` and cache layer |
| **Flutter / Dart** | [`docs/examples/flutter/master_xero_client.dart`](./flutter/master_xero_client.dart) | Dart/Flutter service class covering catalog, search, quote, checkout, wallet, and order tracking |
