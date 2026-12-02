# MASTER XERO Platform Ecosystem Architecture

Version: `3.0.0 (Adam22 Final Platform Phase)`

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
│  • Order Lifecycle & Credential Vault (orderService)                 │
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

---

## 2. Core Architectural Invariants

1. **Single Gateway Rule**:
   - External clients (Website, Partner Apps, Mobile Apps) **never** connect directly to upstream suppliers (`AiToolShop`, `NyStore`, `Cuppon'sHub`, `ZFour`, `AIVault Hub`).
   - All external traffic flows through `MASTER XERO API V1` (`/api/v1/*`).
   - Zero supplier names, supplier costs, supplier product IDs, or markup formulas ever appear in customer or partner responses.

2. **Product Family & Category Layer (`catalogFamilyService`)**:
   - Over 500+ mirrored supplier SKUs are automatically normalized into clean **Product Families** (e.g., `📦 Muse AI ▸ 5 Plans`, `📦 ChatGPT`, `📦 Claude`, `📦 Canva`, `📦 Spotify`) across 9 V3 categories (`🧠 AI & Bots`, `🎬 Streaming`, `🎨 Design & Creative`, `🛡 VPN & Security`, `📱 Social Media`, `📚 Education`, `💼 Productivity`, `📧 Email Services`, `👑 XERO Exclusive`).
   - Plans within each family are automatically ordered by token volume, duration, or tier (`🥉`, `🥈`, `🥇`, `💎`, `👑`).

3. **Loss-Proof Smart Pricing Command Center (`pricingService`)**:
   - Supports 3 pricing modes:
     - `GLOBAL`: `supplier_cost + global_markup`
     - `DYNAMIC_OVERRIDE`: `supplier_cost + global_markup + dynamic_adjustment` (auto-recalculates when supplier costs change)
     - `FIXED_PRICE`: Manual retail price guarded by Loss Protection
   - **Automatic Loss Protection**: On every supplier sync, if `new_supplier_cost >= current_sell`, the product is automatically **Frozen** (or **Hidden**) and removed from active customer availability, while an instant `⚠ PRICE CHANGE DETECTED` alert is sent to Admins.

4. **Atomic Wallet & Order Failover Engine (`walletService` & `orderService`)**:
   - All balances use `Decimal` (`decimal.js`) with `ROUND_HALF_UP` precision.
   - Checkout locks funds atomically (`LOCK`), routes fulfillment across mapped primary and backup suppliers, commits debit (`DEBIT`) on credential delivery, or automatically unlocks (`UNLOCK`) if all suppliers fail.

5. **Multi-Layer Caching & Performance**:
   - L1 in-memory hot snapshot (`FamilyIndexSnapshot` + `menuCache`) and L2 Redis versioned cache (`v3:fam_idx:v<ver>`, `catalog:ver`) deliver `<5ms` warm catalog/family reads and `<500ms` `/start` boot latency.
