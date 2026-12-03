import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { Router, Request, Response, NextFunction } from 'express';
import { db } from '../db/index.js';
import { config, getSanitizedConfig } from '../config/env.js';
import { telegramBotRouter } from '../telegram/bot.js';
import { pricingService } from '../services/pricing.js';
import { supplierService } from '../services/supplier.js';
import { supplierEcosystemService } from '../services/supplierEcosystem.js';
import { NyStoreDriver } from '../services/supplierDrivers.js';
import { orderService } from '../services/order.js';
import { manualPaymentService } from '../services/manualPayment.js';
import { binanceService } from '../services/binance.js';
import { walletService } from '../services/wallet.js';
import { giveawayService } from '../services/giveaway.js';
import { partnerApiService } from '../services/partnerApi.js';
import { apiV1Router } from './v1.js';
import { createLogger } from '../services/logger.js';

const logger = createLogger('ApiRoutes');
export const apiRouter = Router();

function timingSafeEqualSecret(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function extractAdminToken(req: Request): string {
  const headerSecret = typeof req.headers['x-admin-api-secret'] === 'string'
    ? req.headers['x-admin-api-secret'].trim()
    : '';
  if (headerSecret) return headerSecret;

  const authHeader = typeof req.headers.authorization === 'string'
    ? req.headers.authorization.trim()
    : '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

export function requireAdminApiAuth(req: Request, res: Response, next: NextFunction): void {
  const configuredSecret = config.adminApiSecret;
  const isProd = (process.env.NODE_ENV || config.nodeEnv) === 'production';

  if (!configuredSecret) {
    if (isProd) {
      res.status(503).json({
        error: 'Admin API routes are disabled in production until ADMIN_API_SECRET is configured.',
      });
      return;
    }
    next();
    return;
  }

  const provided = extractAdminToken(req);
  if (!provided || !timingSafeEqualSecret(provided, configuredSecret)) {
    res.status(401).json({ error: 'Unauthorized: valid admin authorization is required.' });
    return;
  }

  next();
}

// Health check for Railway and orchestrators
apiRouter.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Readiness check
apiRouter.get('/ready', async (_req: Request, res: Response) => {
  try {
    await db.query('SELECT 1');
    res.status(200).json({ ready: true, database: 'connected' });
  } catch (err: any) {
    res.status(503).json({ ready: false, database: 'error', error: err.message });
  }
});

// System Diagnostics & Info
apiRouter.get('/api/health', async (_req: Request, res: Response) => {
  try {
    const dbOk = await db.query('SELECT 1').then(() => true).catch(() => false);
    const binanceTest = await binanceService.testReadOnlyVerification();
    const configSanitized = getSanitizedConfig();

    res.json({
      status: dbOk ? 'healthy' : 'degraded',
      database: dbOk ? 'connected' : 'disconnected',
      isInMemoryDb: db.getIsInMemory(),
      config: configSanitized,
      binanceStatus: binanceTest,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

// Public API Documentation & Swagger Hosting Routes
apiRouter.get(['/docs', '/api-docs'], (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>MASTER XERO API V1 — Documentation</title>
  <style>
    :root {
      --bg: #090d16;
      --card-bg: #111c30;
      --border: #1e293b;
      --accent: #38bdf8;
      --accent-hover: #0ea5e9;
      --text: #f8fafc;
      --text-muted: #94a3b8;
      --code-bg: #050811;
      --get: #10b981;
      --post: #6366f1;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: var(--bg); color: var(--text); line-height: 1.6; display: flex; min-height: 100vh; }
    
    /* Sidebar */
    aside { width: 280px; background: var(--card-bg); border-right: 1px solid var(--border); position: fixed; top: 0; bottom: 0; left: 0; overflow-y: auto; padding: 24px; }
    aside h2 { font-size: 16px; color: var(--accent); margin-bottom: 20px; letter-spacing: 0.5px; text-transform: uppercase; }
    aside ul { list-style: none; }
    aside li { margin-bottom: 10px; }
    aside a { color: var(--text-muted); text-decoration: none; font-size: 14px; display: block; padding: 6px 10px; border-radius: 6px; transition: all 0.2s; }
    aside a:hover { color: var(--text); background: rgba(56, 189, 248, 0.1); }
    aside .section-title { font-size: 11px; text-transform: uppercase; color: #64748b; margin-top: 16px; margin-bottom: 6px; font-weight: 700; letter-spacing: 1px; }

    /* Main Content */
    main { margin-left: 280px; flex: 1; padding: 40px 60px; max-width: 1100px; }
    h1 { font-size: 32px; font-weight: 800; color: #fff; margin-bottom: 16px; }
    h2 { font-size: 22px; font-weight: 700; color: #fff; margin-top: 40px; margin-bottom: 16px; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
    h3 { font-size: 18px; font-weight: 600; color: var(--accent); margin-top: 24px; margin-bottom: 12px; }
    p { color: var(--text-muted); margin-bottom: 16px; font-size: 15px; }
    
    .card { background: var(--card-bg); border: 1px solid var(--border); border-radius: 12px; padding: 24px; margin-bottom: 24px; }
    
    .badge { display: inline-block; padding: 4px 8px; border-radius: 4px; font-size: 12px; font-weight: 700; font-family: ui-monospace, monospace; margin-right: 8px; }
    .badge.get { background: rgba(16, 185, 129, 0.2); color: var(--get); border: 1px solid rgba(16, 185, 129, 0.4); }
    .badge.post { background: rgba(99, 102, 241, 0.2); color: var(--post); border: 1px solid rgba(99, 102, 241, 0.4); }
    
    code { background: var(--code-bg); padding: 2px 6px; border-radius: 4px; font-family: ui-monospace, monospace; font-size: 13px; color: var(--accent); }
    pre { background: var(--code-bg); border: 1px solid var(--border); border-radius: 8px; padding: 16px; overflow-x: auto; font-family: ui-monospace, monospace; font-size: 13px; color: #e2e8f0; margin-bottom: 16px; }
    
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); font-size: 14px; }
    th { color: var(--text); font-weight: 600; }
    td { color: var(--text-muted); }
    
    .btn { display: inline-block; background: var(--accent); color: #090d16; padding: 10px 18px; border-radius: 8px; font-weight: 700; text-decoration: none; margin-right: 10px; margin-bottom: 10px; transition: background 0.2s; }
    .btn:hover { background: var(--accent-hover); }

    @media (max-width: 900px) {
      aside { display: none; }
      main { margin-left: 0; padding: 20px; }
    }
  </style>
</head>
<body>

  <aside>
    <h2>MASTER XERO API</h2>
    <div class="section-title">Getting Started</div>
    <ul>
      <li><a href="#intro">Overview</a></li>
      <li><a href="#architecture">Architecture</a></li>
      <li><a href="#auth">Authentication</a></li>
      <li><a href="#baseurl">Base URL</a></li>
    </ul>
    <div class="section-title">Endpoints</div>
    <ul>
      <li><a href="#get-categories">GET /categories</a></li>
      <li><a href="#get-products">GET /products</a></li>
      <li><a href="#get-product">GET /product/{id}</a></li>
      <li><a href="#get-search">GET /search</a></li>
      <li><a href="#get-quote">GET /quote</a></li>
      <li><a href="#post-order">POST /order</a></li>
      <li><a href="#get-order">GET /order/{id}</a></li>
      <li><a href="#get-orders">GET /orders</a></li>
      <li><a href="#get-wallet">GET /wallet</a></li>
      <li><a href="#get-stats">GET /stats</a></li>
    </ul>
    <div class="section-title">Reference</div>
    <ul>
      <li><a href="#errors">Error Codes</a></li>
      <li><a href="#ratelimits">Rate Limits</a></li>
      <li><a href="#resources">Interactive Resources</a></li>
    </ul>
  </aside>

  <main>
    <section id="intro">
      <h1>MASTER XERO API V1</h1>
      <p>MASTER XERO provides a unified API for digital products, subscriptions, pricing, orders, wallet management and fulfillment.</p>
      <p>Generate an API key directly from the Telegram bot and use the endpoints below to integrate your website, application or platform.</p>
    </section>

    <section id="architecture">
      <h2>Website Integration Guide</h2>
      <p>Connect any website or application to MASTER XERO. MASTER XERO automatically handles pricing, availability, fulfillment and delivery internally. No additional integrations are required.</p>
      <pre>Website / Application
   ↓
MASTER XERO API V1</pre>
    </section>

    <section id="baseurl">
      <h2>Base URL</h2>
      <p>All API requests should be made against the primary production gateway:</p>
      <pre>https://masterxero-production.up.railway.app/api/v1</pre>
    </section>

    <section id="auth">
      <h2>Authentication</h2>
      <p>All authenticated endpoints require an API key generated from the Telegram bot. Pass your key using the <code>X-API-Key</code> header or HTTP Bearer authentication. Backend-for-Frontend (BFF) website keys may also pass the end-customer ID via <code>X-User-Id</code>.</p>
      <pre># Header Example
X-API-Key: mx_live_xxxxx

# Bearer Example
Authorization: Bearer mx_live_xxxxx</pre>
    </section>

    <section id="endpoints">
      <h2>API Endpoints</h2>

      <!-- 1. Categories -->
      <div class="card" id="get-categories">
        <h3><span class="badge get">GET</span> /api/v1/categories</h3>
        <p>Retrieve all active store categories (AI & Bots, Streaming, VPN & Security, Design & Creative, etc.).</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X GET "https://masterxero-production.up.railway.app/api/v1/categories" \\
  -H "X-API-Key: mx_live_xxxxx"</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/categories', {
  headers: { 'X-API-Key': 'mx_live_xxxxx' }
});
const data = await res.json();
console.log(data);</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.get(
    "https://masterxero-production.up.railway.app/api/v1/categories",
    headers={"X-API-Key": "mx_live_xxxxx"}
)
print(res.json())</pre>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "categories": [
    {
      "id": "cat_ai-tools",
      "slug": "ai-tools",
      "name": "🧠 AI &amp; Bots",
      "familyCount": 18,
      "planCount": 64
    },
    {
      "id": "cat_streaming",
      "slug": "streaming",
      "name": "🎬 Streaming",
      "familyCount": 9,
      "planCount": 27
    }
  ],
  "totalFamilies": 45,
  "totalPlans": 180
}</pre>
      </div>

      <!-- 2. Products -->
      <div class="card" id="get-products">
        <h3><span class="badge get">GET</span> /api/v1/products</h3>
        <p>Retrieve available products and plans organized into clean product families and ordered token/tier plans.</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X GET "https://masterxero-production.up.railway.app/api/v1/products" \\
  -H "X-API-Key: mx_live_xxxxx"</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/products', {
  headers: { 'X-API-Key': 'mx_live_xxxxx' }
});
const data = await res.json();</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.get(
    "https://masterxero-production.up.railway.app/api/v1/products",
    headers={"X-API-Key": "mx_live_xxxxx"}
)
data = res.json()</pre>

        <h4>Query Parameters</h4>
        <p>Optional: <code>categoryId</code> (e.g. <code>cat_ai-tools</code>), <code>family</code> (e.g. <code>muse_ai</code>), <code>featured=true</code>, <code>flat=true</code>, <code>page=1</code>, <code>pageSize=20</code> (max 100).</p>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "page": 1,
  "pageSize": 20,
  "totalFamilies": 1,
  "totalPages": 1,
  "families": [
    {
      "familyKey": "muse_ai",
      "familyName": "Muse AI",
      "iconEmoji": "🧠",
      "categoryId": "cat_ai-tools",
      "categorySlug": "ai-tools",
      "categoryName": "🧠 AI &amp; Bots",
      "planCount": 2,
      "minPrice": "2.50",
      "maxPrice": "9.90",
      "inStockCount": 2,
      "isFeatured": true,
      "plans": [
        {
          "id": "sp_muse_1b",
          "name": "Muse AI 1B",
          "planLabel": "1 Billion Tokens",
          "tierBadge": "🥉",
          "description": "Muse AI 1 Billion Tokens — Instant delivery",
          "categoryId": "cat_ai-tools",
          "categoryName": "🧠 AI &amp; Bots",
          "sellingPrice": "2.50",
          "currency": "USDT",
          "stock": 25,
          "isUnlimited": false,
          "requiresEmail": false,
          "duration": "1 Month",
          "warrantySummary": "Full duration replacement warranty",
          "isFeatured": true,
          "isAvailable": true,
          "sortWeight": 200
        }
      ]
    }
  ]
}</pre>
      </div>

      <!-- 3. Single Product -->
      <div class="card" id="get-product">
        <h3><span class="badge get">GET</span> /api/v1/product/{id}</h3>
        <p>Retrieve detailed specifications, real-time stock, and exact retail price for a specific product ID.</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X GET "https://masterxero-production.up.railway.app/api/v1/product/sp_muse_5b" \\
  -H "X-API-Key: mx_live_xxxxx"</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/product/sp_muse_5b', {
  headers: { 'X-API-Key': 'mx_live_xxxxx' }
});
const data = await res.json();</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.get(
    "https://masterxero-production.up.railway.app/api/v1/product/sp_muse_5b",
    headers={"X-API-Key": "mx_live_xxxxx"}
)
data = res.json()</pre>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "product": {
    "id": "sp_muse_5b",
    "name": "Muse AI 5B",
    "planLabel": "5 Billion Tokens",
    "tierBadge": "🥇",
    "description": "Muse AI 5 Billion Tokens — Instant delivery",
    "categoryId": "cat_ai-tools",
    "categoryName": "🧠 AI &amp; Bots",
    "sellingPrice": "9.90",
    "currency": "USDT",
    "stock": 42,
    "isUnlimited": false,
    "requiresEmail": false,
    "duration": "1 Month",
    "warrantySummary": "Full duration replacement warranty",
    "isFeatured": true,
    "isAvailable": true,
    "familyKey": "muse_ai",
    "familyName": "Muse AI"
  },
  "family": {
    "familyKey": "muse_ai",
    "familyName": "Muse AI",
    "planCount": 2,
    "minPrice": "2.50",
    "maxPrice": "9.90",
    "plans": []
  }
}</pre>
      </div>

      <!-- 4. Search -->
      <div class="card" id="get-search">
        <h3><span class="badge get">GET</span> /api/v1/search?q={query}</h3>
        <p>Perform indexed multi-plan fuzzy search across the entire product catalog. Accepts <code>q</code> (or <code>query</code> / <code>keyword</code> / <code>search</code>) and optional <code>categoryId</code>, <code>page</code>, <code>pageSize</code>.</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X GET "https://masterxero-production.up.railway.app/api/v1/search?q=muse" \\
  -H "X-API-Key: mx_live_xxxxx"</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/search?q=muse', {
  headers: { 'X-API-Key': 'mx_live_xxxxx' }
});
const data = await res.json();</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.get(
    "https://masterxero-production.up.railway.app/api/v1/search",
    params={"q": "muse"},
    headers={"X-API-Key": "mx_live_xxxxx"}
)
data = res.json()</pre>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "query": "muse",
  "page": 1,
  "pageSize": 12,
  "total": 1,
  "totalPages": 1,
  "families": [
    {
      "familyKey": "muse_ai",
      "familyName": "Muse AI",
      "iconEmoji": "🧠",
      "categoryId": "cat_ai-tools",
      "categorySlug": "ai-tools",
      "categoryName": "🧠 AI &amp; Bots",
      "planCount": 2,
      "minPrice": "2.50",
      "maxPrice": "9.90",
      "inStockCount": 2,
      "isFeatured": true,
      "plans": [
        {
          "id": "sp_muse_5b",
          "name": "Muse AI 5B",
          "planLabel": "5 Billion Tokens",
          "sellingPrice": "9.90",
          "currency": "USDT",
          "stock": 42,
          "isAvailable": true
        }
      ]
    }
  ]
}</pre>
      </div>

      <!-- 5. Quote -->
      <div class="card" id="get-quote">
        <h3><span class="badge get">GET</span> /api/v1/quote?productId={id}&quantity={qty}</h3>
        <p>Get real-time retail USDT price calculation and stock availability before placing an order.</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X GET "https://masterxero-production.up.railway.app/api/v1/quote?productId=sp_muse_5b&quantity=2" \\
  -H "X-API-Key: mx_live_xxxxx"</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/quote?productId=sp_muse_5b&quantity=2', {
  headers: { 'X-API-Key': 'mx_live_xxxxx' }
});
const data = await res.json();</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.get(
    "https://masterxero-production.up.railway.app/api/v1/quote",
    params={"productId": "sp_muse_5b", "quantity": 2},
    headers={"X-API-Key": "mx_live_xxxxx"}
)
data = res.json()</pre>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "quote": {
    "productId": "sp_muse_5b",
    "name": "Muse AI 5B",
    "planLabel": "5 Billion Tokens",
    "categoryId": "cat_ai-tools",
    "categoryName": "🧠 AI &amp; Bots",
    "unitPrice": "9.90",
    "quantity": 2,
    "totalPrice": "19.80",
    "currency": "USDT",
    "inStock": true,
    "stock": 42,
    "isUnlimited": false,
    "requiresEmail": false,
    "duration": "1 Month"
  }
}</pre>
      </div>

      <!-- 6. Order -->
      <div class="card" id="post-order">
        <h3><span class="badge post">POST</span> /api/v1/order</h3>
        <p>Execute an idempotent, instant order. Automatically deducts wallet balance and returns fulfillment credentials. Optional fields: <code>customerEmail</code>, <code>expectedUnitPrice</code>, and <code>userId</code> (Master key only).</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X POST "https://masterxero-production.up.railway.app/api/v1/order" \\
  -H "X-API-Key: mx_live_xxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"productId": "sp_muse_5b", "quantity": 1, "idempotencyKey": "ord_unique_998877"}'</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/order', {
  method: 'POST',
  headers: {
    'X-API-Key': 'mx_live_xxxxx',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    productId: 'sp_muse_5b',
    quantity: 1,
    idempotencyKey: 'ord_unique_998877'
  })
});
const data = await res.json();</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.post(
    "https://masterxero-production.up.railway.app/api/v1/order",
    headers={"X-API-Key": "mx_live_xxxxx"},
    json={
        "productId": "sp_muse_5b",
        "quantity": 1,
        "idempotencyKey": "ord_unique_998877"
    }
)
data = res.json()</pre>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "order": {
    "id": "ord_1764648000_ab12c",
    "orderId": "ord_1764648000_ab12c",
    "status": "COMPLETED",
    "totalCharged": "9.90",
    "currency": "USDT",
    "deliveredItems": ["MUSE-TOKEN-KEY-001"],
    "message": "Order fulfilled and delivered."
  }
}</pre>
      </div>

      <!-- 7. Get Single Order -->
      <div class="card" id="get-order">
        <h3><span class="badge get">GET</span> /api/v1/order/{id}</h3>
        <p>Retrieve details and delivery credentials for a specific order ID.</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X GET "https://masterxero-production.up.railway.app/api/v1/order/ord_1764648000_ab12c" \\
  -H "X-API-Key: mx_live_xxxxx"</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/order/ord_1764648000_ab12c', {
  headers: { 'X-API-Key': 'mx_live_xxxxx' }
});
const data = await res.json();</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.get(
    "https://masterxero-production.up.railway.app/api/v1/order/ord_1764648000_ab12c",
    headers={"X-API-Key": "mx_live_xxxxx"}
)
data = res.json()</pre>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "order": {
    "id": "ord_1764648000_ab12c",
    "userId": "911252228",
    "productId": "sp_muse_5b",
    "productName": "Muse AI 5B",
    "quantity": 1,
    "unitPrice": "9.90",
    "totalPrice": "9.90",
    "currency": "USDT",
    "status": "COMPLETED",
    "deliveredItems": ["MUSE-TOKEN-KEY-001"],
    "createdAt": "2026-12-02T04:00:00.000Z"
  }
}</pre>
      </div>

      <!-- 8. Get Orders -->
      <div class="card" id="get-orders">
        <h3><span class="badge get">GET</span> /api/v1/orders</h3>
        <p>List all order history associated with your Partner API key.</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X GET "https://masterxero-production.up.railway.app/api/v1/orders" \\
  -H "X-API-Key: mx_live_xxxxx"</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/orders', {
  headers: { 'X-API-Key': 'mx_live_xxxxx' }
});
const data = await res.json();</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.get(
    "https://masterxero-production.up.railway.app/api/v1/orders",
    headers={"X-API-Key": "mx_live_xxxxx"}
)
data = res.json()</pre>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "orders": [
    {
      "id": "ord_1764648000_ab12c",
      "productId": "sp_muse_5b",
      "productName": "Muse AI 5B",
      "quantity": 1,
      "unitPrice": "9.90",
      "totalPrice": "9.90",
      "currency": "USDT",
      "status": "COMPLETED",
      "deliveredItems": ["MUSE-TOKEN-KEY-001"],
      "createdAt": "2026-12-02T04:00:00.000Z"
    }
  ]
}</pre>
      </div>

      <!-- 9. Wallet -->
      <div class="card" id="get-wallet">
        <h3><span class="badge get">GET</span> /api/v1/wallet</h3>
        <p>Retrieve your current USDT balance, locked funds, and available spending limit.</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X GET "https://masterxero-production.up.railway.app/api/v1/wallet" \\
  -H "X-API-Key: mx_live_xxxxx"</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/wallet', {
  headers: { 'X-API-Key': 'mx_live_xxxxx' }
});
const data = await res.json();</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.get(
    "https://masterxero-production.up.railway.app/api/v1/wallet",
    headers={"X-API-Key": "mx_live_xxxxx"}
)
data = res.json()</pre>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "wallet": {
    "userId": "911252228",
    "currency": "USDT",
    "balance": "45.50",
    "locked": "0.00",
    "available": "45.50"
  },
  "history": [
    {
      "id": "led_1764648000_1",
      "entryType": "DEBIT",
      "amount": "9.9000",
      "balanceAfter": "45.5000",
      "reason": "Purchase order ord_1764648000_ab12c",
      "createdAt": "2026-12-02T04:00:00.000Z"
    }
  ]
}</pre>
      </div>

      <!-- 10. Stats -->
      <div class="card" id="get-stats">
        <h3><span class="badge get">GET</span> /api/v1/stats</h3>
        <p>Retrieve store catalog totals, account summary, and your API usage telemetry.</p>
        
        <h4>cURL Example</h4>
        <pre>curl -X GET "https://masterxero-production.up.railway.app/api/v1/stats" \\
  -H "X-API-Key: mx_live_xxxxx"</pre>

        <h4>Node.js Example</h4>
        <pre>const res = await fetch('https://masterxero-production.up.railway.app/api/v1/stats', {
  headers: { 'X-API-Key': 'mx_live_xxxxx' }
});
const data = await res.json();</pre>

        <h4>Python Example</h4>
        <pre>import requests
res = requests.get(
    "https://masterxero-production.up.railway.app/api/v1/stats",
    headers={"X-API-Key": "mx_live_xxxxx"}
)
data = res.json()</pre>

        <h4>Example JSON Response</h4>
        <pre>{
  "ok": true,
  "store": {
    "categoriesCount": 9,
    "familiesCount": 45,
    "plansCount": 180
  },
  "account": {
    "userId": "911252228",
    "walletBalanceUsdt": "45.50",
    "walletAvailableUsdt": "45.50",
    "ordersCount": 12
  },
  "partner": {
    "partnerId": "mxp_mx5oglhr_j1o6",
    "partnerName": "Official Partner Store",
    "keyPrefix": "mx_live_aff7c8...5f86",
    "isActive": true,
    "rateLimitPerMin": 120,
    "requestsToday": 42,
    "totalRequests": 310,
    "ordersToday": 3,
    "totalOrders": 19,
    "revenueTodayUsdt": "29.70",
    "totalRevenueUsdt": "188.10"
  }
}</pre>
      </div>
    </section>

    <section id="errors">
      <h2>Error Codes</h2>
      <p>MASTER XERO API uses standard HTTP response codes and returns <code>{ "ok": false, "error": "..." }</code> on error.</p>
      <table>
        <thead>
          <tr>
            <th>HTTP Code</th>
            <th>Condition</th>
            <th>Description</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><code>400</code></td>
            <td>Validation / Business Rule</td>
            <td>Missing parameters, invalid email/quantity, price changed, out of stock, or insufficient USDT wallet balance.</td>
          </tr>
          <tr>
            <td><code>401</code></td>
            <td>Unauthorized</td>
            <td>Missing, invalid, or revoked <code>X-API-Key</code> / Bearer token.</td>
          </tr>
          <tr>
            <td><code>403</code></td>
            <td>Forbidden</td>
            <td>API key lacks required scope permission or attempted to access another account's order.</td>
          </tr>
          <tr>
            <td><code>404</code></td>
            <td>Not Found</td>
            <td>Product, family, or order ID not found or currently unavailable.</td>
          </tr>
          <tr>
            <td><code>409</code></td>
            <td>Conflict (Idempotency)</td>
            <td>Supplied <code>idempotencyKey</code> belongs to another customer account.</td>
          </tr>
          <tr>
            <td><code>429</code></td>
            <td>Rate Limit Exceeded</td>
            <td>Too many requests in the current 60-second window (default 120 req/min).</td>
          </tr>
          <tr>
            <td><code>500</code></td>
            <td>Internal Server Error</td>
            <td>Unexpected server error. Please retry with the same <code>idempotencyKey</code>.</td>
          </tr>
          <tr>
            <td><code>503</code></td>
            <td>Service Unavailable</td>
            <td>Authentication or database readiness is not yet configured.</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section id="ratelimits">
      <h2>Rate Limits</h2>
      <p>Standard Partner API keys are rate limited to <strong>120 requests per minute</strong>. Response headers include rate limit metadata (<code>X-RateLimit-Reset</code> is a UTC epoch timestamp in seconds):</p>
      <pre>X-RateLimit-Limit: 120
X-RateLimit-Remaining: 118
X-RateLimit-Reset: 1764648060</pre>
    </section>

    <section id="resources">
      <h2>Interactive Resources & Playground</h2>
      <p>Explore the raw specification or test requests interactively using the built-in Swagger UI or Postman Collection.</p>
      <a class="btn" href="/swagger" target="_blank">🔌 Open Swagger UI</a>
      <a class="btn" href="/openapi.yaml" target="_blank">📄 Raw OpenAPI Spec (YAML)</a>
      <a class="btn" href="/postman.json" target="_blank">📬 Postman Collection</a>
    </section>
  </main>

</body>
</html>`);
});


apiRouter.get('/swagger', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MASTER XERO API V1 — Swagger UI</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-bundle.js"></script>
  <script>
    window.onload = () => {
      window.ui = SwaggerUIBundle({
        url: '/openapi.yaml',
        dom_id: '#swagger-ui',
        persistAuthorization: true,
        presets: [SwaggerUIBundle.presets.apis, SwaggerUIBundle.SwaggerUIStandalonePreset],
        layout: "BaseLayout",
      });
    };
  </script>
</body>
</html>`);
});

apiRouter.get('/openapi.yaml', (_req: Request, res: Response) => {
  const filePath = path.resolve(process.cwd(), 'docs/openapi/master-xero-v1.yaml');
  if (fs.existsSync(filePath)) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'text/yaml; charset=utf-8');
    res.sendFile(filePath);
  } else {
    res.status(404).send('OpenAPI spec not found');
  }
});

apiRouter.get('/postman.json', (_req: Request, res: Response) => {
  const filePath = path.resolve(process.cwd(), 'docs/postman/master-xero-v1.postman_collection.json');
  if (fs.existsSync(filePath)) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.sendFile(filePath);
  } else {
    res.status(404).send('Postman collection not found');
  }
});


// Telegram Official Webhook Endpoint
apiRouter.post('/api/telegram/webhook', async (req: Request, res: Response) => {
  const secretHeader = req.headers['x-telegram-bot-api-secret-token'] as string | undefined;
  try {
    const result = await telegramBotRouter.handleUpdate(req.body, secretHeader);
    if (!result.ok && result.status === 'UNAUTHORIZED') {
      res.status(401).json({ error: 'Unauthorized secret token' });
      return;
    }
    res.status(200).json({ ok: true, status: result.status });
  } catch (err: any) {
    logger.error('Webhook error', { error: err.message });
    // Always return 200 to Telegram to prevent retry storms on bad payloads
    res.status(200).json({ ok: true, error: err.message });
  }
});

/**
 * Shared NyStore webhook verification & reconciliation handler.
 */
export async function handleNyStoreWebhookHttp(params: {
  rawBody: string;
  body: any;
  signatureHeader?: string;
  secretHeader?: string;
}): Promise<{ statusCode: number; payload: Record<string, any> }> {
  const expectedSecret = supplierService.getSupplierWebhookSecret('nystore') || config.suppliers.nystore.webhookSecret;
  const authorized = NyStoreDriver.verifyWebhookSignature({
    rawBody: params.rawBody,
    signatureHeader: params.signatureHeader,
    secretHeader: params.secretHeader,
    expectedSecret,
  });

  if (!authorized) {
    return {
      statusCode: 401,
      payload: { ok: false, error: 'Unauthorized NyStore webhook signature' },
    };
  }

  const outcome = await orderService.processSupplierWebhook({
    supplierId: 'nystore',
    payload: params.body,
  });

  return {
    statusCode: 200,
    payload: outcome,
  };
}

// NyStore Supplier Webhook Endpoint
apiRouter.post('/api/webhooks/nystore', async (req: Request, res: Response) => {
  try {
    const rawBody = typeof (req as any).rawBody === 'string' ? (req as any).rawBody : JSON.stringify(req.body || {});
    const signatureHeader =
      (req.headers['nystore-signature'] as string | undefined) ||
      (req.headers['x-nystore-signature'] as string | undefined) ||
      (req.headers['x-signature'] as string | undefined) ||
      (req.headers['x-webhook-signature'] as string | undefined) ||
      (req.headers['x-hub-signature-256'] as string | undefined);
    const secretHeader =
      (req.headers['x-webhook-secret'] as string | undefined) ||
      (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : undefined);

    const out = await handleNyStoreWebhookHttp({
      rawBody,
      body: req.body,
      signatureHeader,
      secretHeader,
    });
    res.status(out.statusCode).json(out.payload);
  } catch (err: any) {
    logger.error('NyStore webhook processing error', { error: err.message });
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Telegram Browser Simulator endpoint (development/authorized admin only)
apiRouter.post('/api/telegram/simulate', requireAdminApiAuth, async (req: Request, res: Response) => {
  const isProd = (process.env.NODE_ENV || config.nodeEnv) === 'production';
  if (isProd) {
    res.status(403).json({ success: false, error: 'Telegram simulator endpoint is disabled in production.' });
    return;
  }
  try {
    const update = req.body;
    if (!update || typeof update !== 'object') {
      res.status(400).json({ success: false, error: 'Invalid Telegram update payload.' });
      return;
    }
    const result = await telegramBotRouter.handleUpdate(update);
    res.json({ success: true, result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Public / Customer Catalog
apiRouter.get('/api/catalog', async (req: Request, res: Response) => {
  try {
    const { categoryId, search, featuredOnly } = req.query;
    const catalog = await pricingService.getCatalog({
      categoryId: categoryId as string,
      search: search as string,
      featuredOnly: featuredOnly === 'true',
      includeHidden: false,
    });
    res.json(catalog);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Categories
apiRouter.get('/api/categories', async (_req: Request, res: Response) => {
  try {
    const categories = await db.query('SELECT * FROM product_categories ORDER BY display_order ASC');
    res.json(categories.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Set Product Pricing
apiRouter.post('/api/admin/price', requireAdminApiAuth, async (req: Request, res: Response) => {
  try {
    const { productId, type, value, adminId } = req.body || {};
    if (typeof productId !== 'string' || !productId.trim()) {
      res.status(400).json({ error: 'productId is required.' });
      return;
    }
    const cleanProductId = productId.trim();
    const admin = typeof adminId === 'string' && adminId.trim() ? adminId.trim() : 'ADMIN_API';

    if (type === 'fixed_price') {
      await pricingService.setFixedRetailPrice(cleanProductId, value, admin);
    } else if (type === 'fixed_markup') {
      await pricingService.setFixedMarkup(cleanProductId, value, admin);
    } else if (type === 'percent_markup') {
      await pricingService.setPercentMarkup(cleanProductId, value, admin);
    } else if (type === 'reset') {
      await pricingService.resetPricing(cleanProductId, admin);
    } else {
      res.status(400).json({ error: 'Invalid pricing update type' });
      return;
    }

    const updated = await pricingService.calculatePrice(cleanProductId);
    res.json({ success: true, updated });
  } catch (err: any) {
    const msg = String(err?.message || 'Pricing update failed');
    const isValidation = /invalid|positive|non-negative|between|not found/i.test(msg);
    res.status(isValidation ? 400 : 500).json({ error: msg });
  }
});

// Admin: Trigger Supplier Sync
apiRouter.post('/api/admin/sync', requireAdminApiAuth, async (_req: Request, res: Response) => {
  try {
    const result = await supplierService.syncCatalogue();
    res.json({ success: true, result });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Supplier Intelligence Search (Read-only across all current & future suppliers)
apiRouter.get('/api/admin/supplier-intelligence', requireAdminApiAuth, async (req: Request, res: Response) => {
  try {
    const rawQuery =
      typeof req.query.q === 'string'
        ? req.query.q
        : typeof req.query.keyword === 'string'
          ? req.query.keyword
          : typeof req.query.search === 'string'
            ? req.query.search
            : '';
    if (rawQuery.length > 120) {
      res.status(400).json({ error: 'Search query must be 120 characters or fewer.' });
      return;
    }
    const includeUnavailable = req.query.includeUnavailable !== 'false';
    const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, rawLimit)) : 50;

    const report = await supplierEcosystemService.searchSupplierIntelligence({
      query: rawQuery,
      includeUnavailable,
      limit,
    });
    res.json(report);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Review Manual Deposits
apiRouter.get('/api/admin/deposits', requireAdminApiAuth, async (_req: Request, res: Response) => {
  try {
    const deposits = await db.query(`
      SELECT d.*, u.username, u.first_name
      FROM deposits d
      LEFT JOIN users u ON d.user_id = u.id
      ORDER BY d.created_at DESC
      LIMIT 50
    `);
    res.json(deposits.rows);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Approve Deposit
apiRouter.post('/api/admin/deposits/:id/approve', requireAdminApiAuth, async (req: Request, res: Response) => {
  try {
    const depositId = String(req.params.id || '').trim();
    if (!depositId) {
      res.status(400).json({ error: 'Deposit ID is required.' });
      return;
    }
    const { adminId, notes } = req.body || {};
    const admin = typeof adminId === 'string' && adminId.trim() ? adminId.trim() : 'ADMIN_API';
    const result = await manualPaymentService.approveDeposit(depositId, admin, notes);
    res.json(result);
  } catch (err: any) {
    const msg = String(err?.message || 'Deposit approval failed');
    const isClientErr = /not found|cannot be approved|must be greater|exceeds|disabled|invalid/i.test(msg);
    res.status(isClientErr ? 400 : 500).json({ error: msg });
  }
});

// Admin: Reject Deposit
apiRouter.post('/api/admin/deposits/:id/reject', requireAdminApiAuth, async (req: Request, res: Response) => {
  try {
    const depositId = String(req.params.id || '').trim();
    if (!depositId) {
      res.status(400).json({ error: 'Deposit ID is required.' });
      return;
    }
    const { adminId, reason } = req.body || {};
    const admin = typeof adminId === 'string' && adminId.trim() ? adminId.trim() : 'ADMIN_API';
    await manualPaymentService.rejectDeposit(depositId, admin, typeof reason === 'string' && reason.trim() ? reason.trim() : 'Rejected by admin');
    res.json({ success: true });
  } catch (err: any) {
    const msg = String(err?.message || 'Deposit rejection failed');
    const isClientErr = /not found|cannot be rejected|only pending/i.test(msg);
    res.status(isClientErr ? 400 : 500).json({ error: msg });
  }
});

// Binance: Run Read-only Diagnostics
apiRouter.get('/api/binance/diagnostics', requireAdminApiAuth, async (_req: Request, res: Response) => {
  try {
    const diagnostics = await binanceService.testReadOnlyVerification();
    res.json(diagnostics);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Wallet & Ledger history
apiRouter.get('/api/wallet/:userId', requireAdminApiAuth, async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.userId || '').trim();
    if (!userId || userId.length > 64) {
      res.status(400).json({ error: 'Valid userId is required.' });
      return;
    }
    const wallet = await walletService.getBalance(userId);
    const history = await walletService.getHistory(userId, 20);
    const reconciliation = await walletService.reconcile(userId);
    res.json({ wallet, history, reconciliation });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Giveaways
apiRouter.get('/api/giveaways', async (req: Request, res: Response) => {
  try {
    const userId = req.query.userId as string | undefined;
    const giveaways = await giveawayService.getActiveGiveaways(userId);
    res.json(giveaways);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: Partner API Dashboard & Key Lifecycle
apiRouter.get('/api/admin/partners', requireAdminApiAuth, async (_req: Request, res: Response) => {
  try {
    const dashboard = await partnerApiService.getDashboardSummary();
    res.json({ ok: true, dashboard });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

apiRouter.post('/api/admin/partners', requireAdminApiAuth, async (req: Request, res: Response) => {
  try {
    const { name, userId, rateLimitPerMin, scopes, adminId } = req.body || {};
    const created = await partnerApiService.createPartner({
      name: String(name || ''),
      userId: typeof userId === 'string' ? userId : undefined,
      rateLimitPerMin: rateLimitPerMin !== undefined ? Number(rateLimitPerMin) : undefined,
      scopes: Array.isArray(scopes) ? scopes : undefined,
      adminId: typeof adminId === 'string' && adminId.trim() ? adminId.trim() : 'ADMIN_API',
    });
    res.json({ ok: true, ...created });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

apiRouter.post('/api/admin/partners/:id/rotate', requireAdminApiAuth, async (req: Request, res: Response) => {
  try {
    const partnerId = String(req.params.id || '').trim();
    const adminId = typeof req.body?.adminId === 'string' && req.body.adminId.trim() ? req.body.adminId.trim() : 'ADMIN_API';
    const rotated = await partnerApiService.rotatePartnerKey(partnerId, adminId);
    res.json({ ok: true, ...rotated });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

apiRouter.post('/api/admin/partners/:id/status', requireAdminApiAuth, async (req: Request, res: Response) => {
  try {
    const partnerId = String(req.params.id || '').trim();
    const isActive = Boolean(req.body?.isActive);
    const adminId = typeof req.body?.adminId === 'string' && req.body.adminId.trim() ? req.body.adminId.trim() : 'ADMIN_API';
    const partner = await partnerApiService.setPartnerStatus(partnerId, isActive, adminId);
    res.json({ ok: true, partner });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

apiRouter.post('/api/admin/partners/:id/rate-limit', requireAdminApiAuth, async (req: Request, res: Response) => {
  try {
    const partnerId = String(req.params.id || '').trim();
    const rateLimitPerMin = Number(req.body?.rateLimitPerMin);
    const adminId = typeof req.body?.adminId === 'string' && req.body.adminId.trim() ? req.body.adminId.trim() : 'ADMIN_API';
    const partner = await partnerApiService.setPartnerRateLimit(partnerId, rateLimitPerMin, adminId);
    res.json({ ok: true, partner });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// MASTER XERO API V1 (Website & Partner Integration Layer)
apiRouter.use('/api/v1', apiV1Router);
