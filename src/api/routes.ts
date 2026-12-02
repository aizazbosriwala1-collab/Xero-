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
  <title>MASTER XERO API V1 — Developer Hub</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 900px; margin: 40px auto; padding: 0 20px; color: #111; line-height: 1.6; background: #0f172a; color: #f8fafc; }
    h1, h2 { color: #38bdf8; }
    a { color: #38bdf8; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 24px; margin-bottom: 20px; }
    code, pre { background: #090d16; padding: 2px 6px; border-radius: 6px; font-family: ui-monospace, monospace; color: #38bdf8; }
    pre { padding: 16px; overflow-x: auto; }
    .btn { display: inline-block; background: #2563eb; color: #fff; padding: 10px 18px; border-radius: 8px; font-weight: 600; margin-right: 10px; margin-bottom: 10px; }
    .btn:hover { background: #1d4ed8; color: #fff; text-decoration: none; }
  </style>
</head>
<body>
  <h1>⚡ MASTER XERO API V1 Platform Hub</h1>
  <p>Welcome to the official developer gateway. MASTER XERO API V1 provides unified access to 500+ digital products, loss-proof pricing, and multi-supplier failover routing.</p>
  
  <div class="card">
    <h2>Quick Links</h2>
    <a class="btn" href="/swagger" target="_blank">🔌 OpenAPI / Swagger UI</a>
    <a class="btn" href="/openapi.yaml" target="_blank">📄 Raw OpenAPI Spec (YAML)</a>
    <a class="btn" href="/postman.json" target="_blank">📬 Postman Collection</a>
    <a class="btn" href="https://t.me/" target="_blank">🤖 Telegram Bot Center</a>
  </div>

  <div class="card">
    <h2>Core Endpoints Overview</h2>
    <ul>
      <li><code>GET /api/v1/categories</code> — List V3 store categories</li>
      <li><code>GET /api/v1/products</code> — List product families and ordered plans</li>
      <li><code>GET /api/v1/product/:id</code> — Single product plan detail</li>
      <li><code>GET /api/v1/search?q=...</code> — Indexed multi-plan search</li>
      <li><code>GET /api/v1/quote?productId=...&quantity=...</code> — Live price & stock quote</li>
      <li><code>POST /api/v1/order</code> — Idempotent order execution & instant delivery</li>
      <li><code>GET /api/v1/wallet</code> — USDT wallet balance & double-entry ledger history</li>
      <li><code>GET /api/v1/stats</code> — Store catalog totals & Partner usage telemetry</li>
    </ul>
  </div>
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
    res.setHeader('Content-Type', 'text/yaml; charset=utf-8');
    res.sendFile(filePath);
  } else {
    res.status(404).send('OpenAPI spec not found');
  }
});

apiRouter.get('/postman.json', (_req: Request, res: Response) => {
  const filePath = path.resolve(process.cwd(), 'docs/postman/master-xero-v1.postman_collection.json');
  if (fs.existsSync(filePath)) {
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
