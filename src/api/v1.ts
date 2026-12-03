import crypto from 'crypto';
import Decimal from 'decimal.js';
import { Router, Request, Response, NextFunction } from 'express';
import { db } from '../db/index.js';
import { config } from '../config/env.js';
import { pricingService } from '../services/pricing.js';
import { catalogFamilyService } from '../services/catalogFamily.js';
import { orderService } from '../services/order.js';
import { walletService } from '../services/wallet.js';
import { partnerApiService } from '../services/partnerApi.js';
import { createLogger } from '../services/logger.js';

const logger = createLogger('MasterXeroApiV1');
export const apiV1Router = Router();

export interface V1AuthContext {
  authMode: 'MASTER' | 'CLIENT';
  clientId?: string;
  partnerName?: string;
  boundUserId?: string;
  rateLimitPerMin?: number;
  scopes: string[];
}

export interface AuthedV1Request extends Request {
  v1Auth?: V1AuthContext;
}

function timingSafeSha256Equal(a: string, b: string): boolean {
  const da = crypto.createHash('sha256').update(a, 'utf8').digest();
  const dbHash = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(da, dbHash);
}

function extractV1ApiKey(req: Request): string {
  const xApiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
  if (xApiKey) return xApiKey;

  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

async function resolveAndValidateApiKey(
  providedKey: string,
  req: AuthedV1Request,
  res: Response
): Promise<{ status: 'OK' | 'INVALID' | 'RATE_LIMITED' }> {
  const masterKey = config.masterXeroApiKey || process.env.MASTER_XERO_API_KEY || '';
  if (masterKey && timingSafeSha256Equal(providedKey, masterKey)) {
    req.v1Auth = {
      authMode: 'MASTER',
      scopes: ['read', 'order', 'wallet', 'stats'],
    };
    return { status: 'OK' };
  }

  try {
    const providedHash = crypto.createHash('sha256').update(providedKey, 'utf8').digest('hex');
    const row = await db.queryRow<{
      id: string;
      name: string;
      user_id: string;
      key_hash: string;
      scopes: string;
      is_active: boolean;
      rate_limit_per_min: number;
    }>(
      `SELECT id, name, user_id, key_hash, scopes, is_active, COALESCE(rate_limit_per_min, 120) as rate_limit_per_min
       FROM api_clients
       WHERE key_hash = $1 AND is_active = TRUE`,
      [providedHash]
    );

    if (row && timingSafeSha256Equal(providedHash, row.key_hash)) {
      const rateLimitPerMin = Math.max(1, Number(row.rate_limit_per_min || 120));
      const rl = await partnerApiService.checkAndRecordRequest(row.id, rateLimitPerMin);
      res.setHeader('X-RateLimit-Limit', String(rl.limit));
      res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
      res.setHeader('X-RateLimit-Reset', String(rl.resetEpochSeconds));

      if (!rl.allowed) {
        res.status(429).json({
          ok: false,
          error: `Rate limit exceeded (${rl.limit} requests/min). Retry after reset window.`,
          rateLimit: {
            limit: rl.limit,
            remaining: 0,
            resetEpochSeconds: rl.resetEpochSeconds,
          },
        });
        return { status: 'RATE_LIMITED' };
      }

      req.v1Auth = {
        authMode: 'CLIENT',
        clientId: row.id,
        partnerName: row.name,
        boundUserId: row.user_id,
        rateLimitPerMin,
        scopes: String(row.scopes || 'read,order,wallet,stats')
          .split(',')
          .map(s => s.trim())
          .filter(Boolean),
      };
      return { status: 'OK' };
    }
  } catch (err: any) {
    logger.warn('API V1 client key lookup error', { error: err?.message });
  }

  return { status: 'INVALID' };
}

/**
 * Website-ready CORS headers & optional Partner API key tracking on public read routes.
 * If a caller supplies an X-API-Key / Bearer token on a public endpoint, it is validated,
 * rate-limited, and counted in the Partner API Dashboard.
 */
apiV1Router.use(async (req: AuthedV1Request, res: Response, next: NextFunction) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization, X-User-Id');
  res.setHeader('X-Master-Xero-Api-Version', '1.0.0');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const providedKey = extractV1ApiKey(req);
  if (providedKey) {
    const authRes = await resolveAndValidateApiKey(providedKey, req, res);
    if (authRes.status === 'RATE_LIMITED') {
      return;
    }
    if (authRes.status === 'INVALID') {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: invalid or revoked MASTER XERO API key.',
      });
      return;
    }
  }

  next();
});

export async function requireV1ApiAuth(req: AuthedV1Request, res: Response, next: NextFunction): Promise<void> {
  if (req.v1Auth) {
    next();
    return;
  }

  const providedKey = extractV1ApiKey(req);
  const masterKey = config.masterXeroApiKey || process.env.MASTER_XERO_API_KEY || '';
  const isProd = (process.env.NODE_ENV || config.nodeEnv) === 'production';

  if (!providedKey) {
    if (!masterKey && isProd) {
      res.status(503).json({
        ok: false,
        error: 'MASTER XERO API V1 authentication is not configured yet.',
      });
      return;
    }
    res.status(401).json({
      ok: false,
      error: 'Unauthorized: provide a valid X-API-Key or Authorization Bearer token.',
    });
    return;
  }

  const authRes = await resolveAndValidateApiKey(providedKey, req, res);
  if (authRes.status === 'RATE_LIMITED') {
    return;
  }
  if (authRes.status === 'OK') {
    next();
    return;
  }

  res.status(401).json({
    ok: false,
    error: 'Unauthorized: invalid or revoked MASTER XERO API key.',
  });
}

function requireV1Scope(...allowedScopes: Array<'read' | 'order' | 'wallet' | 'stats'>) {
  return (req: AuthedV1Request, res: Response, next: NextFunction): void => {
    if (!req.v1Auth) {
      res.status(401).json({ ok: false, error: 'Unauthorized: authentication required.' });
      return;
    }
    if (req.v1Auth.authMode === 'MASTER') {
      next();
      return;
    }
    const scopes = req.v1Auth.scopes.map(s => s.toLowerCase());
    if (scopes.includes('*') || allowedScopes.some(reqScope => scopes.includes(reqScope))) {
      next();
      return;
    }
    res.status(403).json({
      ok: false,
      error: `Forbidden: API key lacks required "${allowedScopes.join('" or "')}" permission.`,
    });
  };
}

function resolveEffectiveUserId(req: AuthedV1Request): string | null {
  if (!req.v1Auth) return null;
  if (req.v1Auth.authMode === 'CLIENT') {
    return req.v1Auth.boundUserId || null;
  }
  const fromBody = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
  const fromQuery = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
  const fromHeader = typeof req.headers['x-user-id'] === 'string' ? req.headers['x-user-id'].trim() : '';
  const candidate = fromBody || fromQuery || fromHeader;
  if (!candidate || candidate.length > 64) return null;
  return candidate;
}

function stripFamilySearchMetadata<T extends { searchText?: string; plans?: Array<Record<string, any>> }>(
  fam: T
): Omit<T, 'searchText'> {
  const { searchText: _omit, plans, ...rest } = fam;
  return {
    ...rest,
    ...(Array.isArray(plans)
      ? {
          plans: plans.map(p => ({
            ...p,
            currency: p.currency || 'USDT',
          })),
        }
      : {}),
  } as Omit<T, 'searchText'>;
}

// =============================================================================
// API V1 MANIFEST
// =============================================================================

apiV1Router.get('/', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    api: 'MASTER XERO API V1',
    version: '1.0.0',
    architecture: 'Website / Application -> MASTER XERO API V1',
    endpoints: {
      public: [
        'GET /api/v1/categories',
        'GET /api/v1/products',
        'GET /api/v1/product/:id',
        'GET /api/v1/search',
        'GET /api/v1/quote',
      ],
      authenticated: [
        'POST /api/v1/order',
        'GET /api/v1/order/:id',
        'GET /api/v1/orders',
        'GET /api/v1/wallet',
        'GET /api/v1/stats',
      ],
    },
  });
});

// =============================================================================
// PUBLIC CATALOG, CATEGORIES, PRODUCT DETAIL, SEARCH & QUOTE (ZERO SUPPLIER LEAKAGE)
// =============================================================================

apiV1Router.get('/categories', async (_req: Request, res: Response) => {
  try {
    const [categories, counts] = await Promise.all([
      pricingService.getCategories(true),
      catalogFamilyService.getCategoryFamilyCounts(),
    ]);
    res.json({
      ok: true,
      categories: categories.map(c => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        familyCount: counts.counts[c.id] || 0,
        planCount: counts.planCounts[c.id] || 0,
      })),
      totalFamilies: counts.totalFamilies,
      totalPlans: counts.totalPlans,
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

apiV1Router.get('/products', async (req: Request, res: Response) => {
  try {
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : undefined;
    const familyParam = typeof req.query.family === 'string' ? req.query.family.trim() : undefined;
    const featuredOnly = req.query.featured === 'true';
    const flatMode = req.query.flat === 'true';
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(req.query.pageSize || '20'), 10) || 20));

    if (familyParam) {
      const fam = await catalogFamilyService.getFamilyByKey(familyParam);
      if (!fam) {
        res.status(404).json({ ok: false, error: 'Product family not found.' });
        return;
      }
      res.json({
        ok: true,
        family: stripFamilySearchMetadata(fam),
      });
      return;
    }

    const resPage = await catalogFamilyService.listFamilies({
      categoryId,
      featuredOnly,
      page,
      pageSize,
    });

    const sanitizedFamilies =
      page > resPage.totalPages ? [] : resPage.families.map(stripFamilySearchMetadata);
    res.json({
      ok: true,
      page,
      pageSize,
      totalFamilies: resPage.total,
      totalPages: resPage.totalPages,
      families: sanitizedFamilies,
      ...(flatMode ? { plans: sanitizedFamilies.flatMap((f: any) => f.plans || []) } : {}),
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

async function handleGetSingleProduct(req: Request, res: Response): Promise<void> {
  try {
    const productId = String(req.params.id || req.query.id || req.query.productId || '').trim();
    if (!productId) {
      res.status(400).json({ ok: false, error: 'Product id is required.' });
      return;
    }

    const idx = await catalogFamilyService.getFamilyIndex();
    for (const fam of idx.families) {
      const plan = fam.plans.find(p => p.id === productId);
      if (plan) {
        const cleanFamily = stripFamilySearchMetadata(fam);
        res.json({
          ok: true,
          product: {
            ...plan,
            currency: 'USDT',
            familyKey: fam.familyKey,
            familyName: fam.familyName,
          },
          family: cleanFamily,
        });
        return;
      }
    }

    // Fallback check if product exists as a familyKey
    const byFamily = await catalogFamilyService.getFamilyByKey(productId);
    if (byFamily && byFamily.plans.length > 0) {
      const primaryPlan = byFamily.plans[0];
      res.json({
        ok: true,
        product: {
          ...primaryPlan,
          currency: 'USDT',
          familyKey: byFamily.familyKey,
          familyName: byFamily.familyName,
        },
        family: stripFamilySearchMetadata(byFamily),
      });
      return;
    }

    const plan = await catalogFamilyService.getPublicPlanById(productId);
    if (!plan) {
      res.status(404).json({ ok: false, error: 'Product not found or currently unavailable.' });
      return;
    }

    res.json({
      ok: true,
      product: {
        ...plan,
        currency: 'USDT',
      },
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
}

apiV1Router.get('/product', handleGetSingleProduct);
apiV1Router.get('/product/:id', handleGetSingleProduct);
apiV1Router.get('/products/:id', handleGetSingleProduct);

apiV1Router.get('/search', async (req: Request, res: Response) => {
  try {
    const query =
      typeof req.query.q === 'string'
        ? req.query.q.trim()
        : typeof req.query.query === 'string'
          ? req.query.query.trim()
          : typeof req.query.keyword === 'string'
            ? req.query.keyword.trim()
            : typeof req.query.search === 'string'
              ? req.query.search.trim()
              : '';
    if (query.length > 120) {
      res.status(400).json({ ok: false, error: 'Search query must be 120 characters or fewer.' });
      return;
    }
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : undefined;
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(req.query.pageSize || '12'), 10) || 12));

    const results = await catalogFamilyService.searchFamilies(query, page, pageSize, categoryId);
    const sanitizedSearchFamilies =
      page > results.totalPages ? [] : results.families.map(stripFamilySearchMetadata);
    res.json({
      ok: true,
      query: results.query,
      page,
      pageSize,
      total: results.total,
      totalPages: results.totalPages,
      families: sanitizedSearchFamilies,
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

apiV1Router.get('/quote', async (req: Request, res: Response) => {
  try {
    const productId = typeof req.query.productId === 'string' ? req.query.productId.trim() : '';
    const quantity = Math.max(1, Math.min(50, Number.parseInt(String(req.query.quantity || '1'), 10) || 1));

    if (!productId) {
      res.status(400).json({ ok: false, error: 'productId query parameter is required.' });
      return;
    }

    const plan = await catalogFamilyService.getPublicPlanById(productId);
    if (!plan) {
      res.status(404).json({ ok: false, error: 'Product not found or currently unavailable.' });
      return;
    }

    const inStock = plan.isUnlimited || plan.stock >= quantity;
    const totalPrice = new Decimal(plan.sellingPrice).times(quantity).toFixed(2);

    res.json({
      ok: true,
      quote: {
        productId: plan.id,
        name: plan.name,
        planLabel: plan.planLabel,
        categoryId: plan.categoryId,
        categoryName: plan.categoryName,
        unitPrice: plan.sellingPrice,
        quantity,
        totalPrice,
        currency: 'USDT',
        inStock,
        stock: plan.stock,
        isUnlimited: plan.isUnlimited,
        requiresEmail: plan.requiresEmail,
        duration: plan.duration,
      },
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// =============================================================================
// AUTHENTICATED ORDER, ORDERS, WALLET & STATS ENDPOINTS
// =============================================================================

apiV1Router.post('/order', requireV1ApiAuth, requireV1Scope('order'), async (req: AuthedV1Request, res: Response) => {
  try {
    const userId = resolveEffectiveUserId(req);
    if (!userId) {
      res.status(400).json({ ok: false, error: 'userId is required for order placement.' });
      return;
    }

    const { productId, quantity, customerEmail, idempotencyKey, expectedUnitPrice } = req.body || {};
    if (typeof productId !== 'string' || !productId.trim()) {
      res.status(400).json({ ok: false, error: 'productId is required.' });
      return;
    }

    const cleanQty = Number.parseInt(String(quantity ?? 1), 10);
    if (!Number.isFinite(cleanQty) || cleanQty < 1 || cleanQty > 50) {
      res.status(400).json({ ok: false, error: 'quantity must be an integer between 1 and 50.' });
      return;
    }

    if (customerEmail !== undefined && customerEmail !== null && customerEmail !== '') {
      if (
        typeof customerEmail !== 'string' ||
        customerEmail.trim().length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())
      ) {
        res.status(400).json({ ok: false, error: 'Invalid customerEmail format.' });
        return;
      }
    }

    let cleanIdempotencyKey: string | undefined;
    if (idempotencyKey !== undefined && idempotencyKey !== null && idempotencyKey !== '') {
      if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length > 128) {
        res.status(400).json({ ok: false, error: 'idempotencyKey must be a string of 128 characters or fewer.' });
        return;
      }
      cleanIdempotencyKey = idempotencyKey.trim();
    }

    let cleanExpectedPrice: string | undefined;
    if (expectedUnitPrice !== undefined && expectedUnitPrice !== null && expectedUnitPrice !== '') {
      const priceStr = String(expectedUnitPrice).trim();
      try {
        const parsed = new Decimal(priceStr);
        if (!parsed.isFinite() || parsed.lessThanOrEqualTo(0)) {
          res.status(400).json({ ok: false, error: 'expectedUnitPrice must be a positive number.' });
          return;
        }
        cleanExpectedPrice = parsed.toFixed(4);
      } catch {
        res.status(400).json({ ok: false, error: 'Invalid expectedUnitPrice format.' });
        return;
      }
    }

    const result = await orderService.checkout({
      userId,
      productId: productId.trim(),
      quantity: cleanQty,
      customerEmail: typeof customerEmail === 'string' && customerEmail.trim() ? customerEmail.trim() : undefined,
      idempotencyKey:
        cleanIdempotencyKey || `API_V1_${userId}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      expectedUnitPrice: cleanExpectedPrice,
    });

    if (result.success && req.v1Auth?.clientId && result.orderId) {
      const ordRow = await db
        .queryRow<{ total_price: string }>('SELECT total_price FROM local_orders WHERE id = $1', [result.orderId])
        .catch(() => null);
      const revUsdt = ordRow?.total_price || '0';
      await partnerApiService.recordPartnerOrder(req.v1Auth.clientId, revUsdt);
    }

    res.status(result.success ? 200 : 400).json({
      ok: result.success,
      order: {
        id: result.orderId,
        orderId: result.orderId,
        status: result.status,
        totalCharged: result.totalCharged,
        currency: 'USDT',
        deliveredItems: result.deliveredItems,
        message: result.message,
      },
    });
  } catch (err: any) {
    const msg = String(err?.message || 'Order execution failed');
    if (/idempotency key belongs to another/i.test(msg)) {
      res.status(409).json({ ok: false, error: msg });
      return;
    }
    if (/access denied|forbidden/i.test(msg)) {
      res.status(403).json({ ok: false, error: msg });
      return;
    }
    if (/product not found/i.test(msg)) {
      res.status(404).json({ ok: false, error: msg });
      return;
    }
    const isClientErr = /insufficient|not found|required|invalid|stock|unavailable|price/i.test(msg);
    res.status(isClientErr ? 400 : 500).json({ ok: false, error: msg });
  }
});

async function handleGetSingleOrder(req: AuthedV1Request, res: Response): Promise<void> {
  try {
    const orderId = String(req.params.id || req.query.id || req.query.order_id || '').trim();
    if (!orderId) {
      res.status(400).json({ ok: false, error: 'Order id is required.' });
      return;
    }

    const userId = resolveEffectiveUserId(req);
    const isMaster = req.v1Auth?.authMode === 'MASTER';
    if (!userId && !isMaster) {
      res.status(400).json({ ok: false, error: 'userId is required.' });
      return;
    }

    const orderRow = await db.queryRow<any>(
      `SELECT lo.id, lo.user_id as "userId", lo.product_id as "productId",
              COALESCE(po.display_name_override, sp.original_name) as "productName",
              lo.quantity, lo.unit_price as "unitPrice", lo.total_price as "totalPrice",
              lo.customer_email as "customerEmail", lo.status, lo.created_at as "createdAt"
       FROM local_orders lo
       JOIN supplier_products sp ON lo.product_id = sp.id
       LEFT JOIN product_overrides po ON lo.product_id = po.product_id
       WHERE lo.id = $1`,
      [orderId]
    );

    if (!orderRow) {
      res.status(404).json({ ok: false, error: `Order ${orderId} not found.` });
      return;
    }

    if (!isMaster && orderRow.userId !== userId) {
      res.status(403).json({ ok: false, error: 'Forbidden: you cannot inspect another user order.' });
      return;
    }

    const deliveredItems = await orderService.getOrderCredentials(
      orderId,
      userId || orderRow.userId,
      isMaster
    );

    res.json({
      ok: true,
      order: {
        id: orderRow.id,
        userId: orderRow.userId,
        productId: orderRow.productId,
        productName: orderRow.productName,
        quantity: Number(orderRow.quantity),
        unitPrice: new Decimal(orderRow.unitPrice || '0').toFixed(2),
        totalPrice: new Decimal(orderRow.totalPrice || '0').toFixed(2),
        currency: 'USDT',
        customerEmail: orderRow.customerEmail || undefined,
        status: orderRow.status,
        deliveredItems,
        createdAt: orderRow.createdAt,
      },
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
}

apiV1Router.get('/order', requireV1ApiAuth, requireV1Scope('read', 'order'), handleGetSingleOrder);
apiV1Router.get('/order/:id', requireV1ApiAuth, requireV1Scope('read', 'order'), handleGetSingleOrder);

apiV1Router.get('/orders', requireV1ApiAuth, requireV1Scope('read', 'order'), async (req: AuthedV1Request, res: Response) => {
  try {
    const userId = resolveEffectiveUserId(req);
    if (!userId) {
      res.status(400).json({ ok: false, error: 'userId is required.' });
      return;
    }
    const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));
    const orders = await orderService.getCustomerOrders(userId, limit);

    res.json({
      ok: true,
      orders: orders.map(o => ({
        id: o.id,
        productId: o.productId,
        productName: o.productName,
        quantity: o.quantity,
        unitPrice: o.unitPrice,
        totalPrice: o.totalPrice,
        currency: 'USDT',
        customerEmail: o.customerEmail,
        status: o.status,
        deliveredItems: o.deliveredItems,
        createdAt: o.createdAt,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

apiV1Router.get('/wallet', requireV1ApiAuth, requireV1Scope('wallet'), async (req: AuthedV1Request, res: Response) => {
  try {
    const userId = resolveEffectiveUserId(req);
    if (!userId) {
      res.status(400).json({ ok: false, error: 'userId is required.' });
      return;
    }
    const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit || '10'), 10) || 10));
    const [{ balance, locked, available }, history] = await Promise.all([
      walletService.getBalance(userId),
      walletService.getHistory(userId, limit),
    ]);

    res.json({
      ok: true,
      wallet: {
        userId,
        currency: 'USDT',
        balance: balance.toFixed(2),
        locked: locked.toFixed(2),
        available: available.toFixed(2),
      },
      history: history.map(h => ({
        id: h.id,
        entryType: h.entryType,
        amount: h.amount,
        balanceAfter: h.balanceAfter,
        reason: h.reason,
        createdAt: h.createdAt,
      })),
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

apiV1Router.get('/stats', requireV1ApiAuth, requireV1Scope('stats'), async (req: AuthedV1Request, res: Response) => {
  try {
    const userId = resolveEffectiveUserId(req);
    const [categories, famCounts] = await Promise.all([
      pricingService.getCategories(true),
      catalogFamilyService.getCategoryFamilyCounts(),
    ]);

    let userSummary: Record<string, any> | undefined;
    if (userId) {
      const [{ available, balance }, ordCountRow] = await Promise.all([
        walletService.getBalance(userId),
        db.queryRow<{ cnt: string }>('SELECT COUNT(*) as cnt FROM local_orders WHERE user_id = $1', [userId]),
      ]);
      userSummary = {
        userId,
        walletBalanceUsdt: balance.toFixed(2),
        walletAvailableUsdt: available.toFixed(2),
        ordersCount: Number.parseInt(ordCountRow?.cnt || '0', 10),
      };
    }

    let partnerUsage: Record<string, any> | undefined;
    if (req.v1Auth?.clientId) {
      const partner = await partnerApiService.getPartnerById(req.v1Auth.clientId);
      if (partner) {
        partnerUsage = {
          partnerId: partner.id,
          partnerName: partner.name,
          keyPrefix: partner.keyPrefix,
          isActive: partner.isActive,
          rateLimitPerMin: partner.rateLimitPerMin,
          requestsToday: partner.requestsToday,
          totalRequests: partner.totalRequests,
          ordersToday: partner.ordersToday,
          totalOrders: partner.totalOrders,
          revenueTodayUsdt: partner.revenueTodayUsdt,
          totalRevenueUsdt: partner.totalRevenueUsdt,
        };
      }
    }

    res.json({
      ok: true,
      store: {
        categoriesCount: categories.length,
        familiesCount: famCounts.totalFamilies,
        plansCount: famCounts.totalPlans,
      },
      ...(userSummary ? { account: userSummary } : {}),
      ...(partnerUsage ? { partner: partnerUsage } : {}),
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Ensure malformed JSON request bodies return clean JSON errors instead of Express HTML errors
apiV1Router.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err && (err.type === 'entity.parse.failed' || (err instanceof SyntaxError && (err as any).status === 400))) {
    res.status(400).json({ ok: false, error: 'Malformed JSON request body.' });
    return;
  }
  next(err);
});
