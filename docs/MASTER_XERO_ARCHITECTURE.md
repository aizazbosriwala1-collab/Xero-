# MASTER XERO Platform Ecosystem Architecture

Version: `3.0.1 (Adam22 Final Platform + Documentation Ecosystem)`

## 1. Platform Topology

MASTER XERO operates as a unified digital product marketplace and API gateway powering multiple client surfaces from a single financial and catalog core:

```text
┌────────────────────┐   ┌────────────────────┐   ┌────────────────────┐
│   Official Website │   │   Telegram Bot     │   │ Partner & Mobile   │
│   (Web Storefront) │   │   Marketplace      │   │ Apps (mx_live_xxx) │
└─────────┬──────────┘   └─────────┬──────────┘   └─────────┬──────────┘
          │                        │                        │
          ▼                        │                        ▼
┌──────────────────────────────────┴───────────────────────────────────┐
│                      MASTER XERO API V1 (/api/v1/*)                  │
│        Auth • Rate Limiter • Usage Analytics • Sanitized DTOs        │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│                     MASTER XERO CORE BACKEND                         │
│  • Product Family & Category Engine (catalogFamilyService)           │
│  • Loss-Proof Smart Pricing Command Center (pricingService)          │
│  • Atomic Double-Entry Wallet & Ledger Engine (walletService)        │
│  • Order Lifecycle & AES-256-GCM Credential Vault (orderService)     │
│  • Partner API Key & Telemetry Engine (partnerApiService)            │
│  • Auto Channel Intelligence (channelAnnouncerService)               │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│                  MULTI-SUPPLIER INTELLIGENCE & ROUTER                │
│     Priority Routing • Cost Ranking • Stock Check • Auto Failover    │
└─────┬────────────────┬────────────────┬────────────────┬─────────────┘
      │                │                │                │
      ▼                ▼                ▼                ▼
┌───────────┐    ┌───────────┐   ┌─────────────┐  ┌────────────┐  ┌─────────────┐
│AiToolShop │    │  NyStore  │   │ Cuppon'sHub │  │   ZFour    │  │ AIVault Hub │
└───────────┘    └───────────┘   └─────────────┘  └────────────┘  └─────────────┘
```

*(Note: Legacy `VenteBot` has been formally retired and replaced by `AIVault Hub`.)*

---

## 2. Core Architectural Invariants

1. **Single Gateway Rule**:
   - External clients (Website, Partner Apps, Mobile Apps) **never** connect directly to upstream suppliers (`AiToolShop`, `NyStore`, `Cuppon'sHub`, `ZFour`, `AIVault Hub`).
   - All external traffic flows through `MASTER XERO API V1` (`/api/v1/*`).
   - Zero supplier names, supplier costs, supplier product IDs, or markup formulas ever appear in customer or partner responses.

2. **Fail-Closed Authentication & Isolation**:
   - Partner keys (`mx_live_*`) are SHA-256 hashed (`api_clients.key_hash`) and strictly scoped server-side to `api_clients.user_id`.
   - Master Website Backend key (`MASTER_XERO_API_KEY`) authorizes BFF/SSR requests with explicit `userId` / `X-User-Id`.
   - In `NODE_ENV=production`, unconfigured Master keys fail closed (`503 Service Unavailable`) when no valid Partner key is presented, and `/api/telegram/simulate` is disabled (`403 Forbidden`).

3. **Product Family & Category Layer (`catalogFamilyService`)**:
   - 500+ mirrored supplier SKUs are automatically normalized into clean **Product Families** (e.g., `📦 Muse AI ▸ 5 Plans`, `📦 ChatGPT`, `📦 Claude`, `📦 Canva`, `📦 Spotify`) across 9 V3 categories (`🧠 AI & Bots`, `🎬 Streaming`, `🎨 Design & Creative`, `🛡 VPN & Security`, `📱 Social Media`, `📚 Education`, `💼 Productivity`, `📧 Email Services`, `👑 XERO Exclusive`).
   - Plans within each family are ordered by token volume, duration, or tier (`🥉`, `🥈`, `🥇`, `💎`, `👑`).

4. **Loss-Proof Smart Pricing Command Center (`pricingService`)**:
   - Supports 3 pricing modes:
     - `GLOBAL`: `supplier_cost + global_markup`
     - `DYNAMIC_OVERRIDE`: `supplier_cost + global_markup + dynamic_adjustment` (auto-recalculates when supplier costs change)
     - `FIXED_PRICE`: Manual retail price guarded by Loss Protection
   - **Automatic Loss Protection**: On every supplier sync, if `new_supplier_cost >= current_sell`, the product is automatically **Frozen** (`is_frozen = TRUE`) and removed from active customer availability, while an instant `⚠ PRICE CHANGE DETECTED` alert is sent to Admins.

5. **Atomic Wallet, Credential Vault & Failover (`walletService` & `orderService`)**:
   - All balances use `Decimal` (`decimal.js`) with `ROUND_HALF_UP` precision.
   - Checkout validates idempotency & stock, checks `LIVE_ORDERING_ENABLED`, locks funds atomically (`LOCK`), routes fulfillment across mapped primary and backup suppliers, encrypts credentials with AES-256-GCM (`DELIVERY_ENCRYPTION_KEY`), commits debit (`DEBIT`) on delivery, or automatically unlocks (`UNLOCK`) if all suppliers fail.

6. **Database Schema Integrity (`001`–`012`)**:
   - All migrations are tracked in `schema_migrations` under PostgreSQL advisory lock (`987654321`).
   - Migration `012_partner_api_schema_sync.sql` + `partnerApiService.ensureSchemaColumns()` guarantees `api_clients` and `product_overrides` schema parity across all deployments.

7. **Multi-Layer Caching & Performance**:
   - L1 in-memory hot snapshot (`FamilyIndexSnapshot` + `menuCache`) and L2 Redis versioned cache (`v3:fam_idx:v<ver>`, `catalog:ver`) deliver `<5ms` warm catalog/family reads and `<500ms` `/start` boot latency.
