import crypto from 'crypto';
import Decimal from 'decimal.js';
import { Router, Request, Response, NextFunction } from 'express';
import { db } from '../db/index.js';
import { config } from '../config/env.js';
import { pricingService } from '../services/pricing.js';
import { catalogFamilyService } from '../services/catalogFamily.js';
import { orderService } from '../services/order.js';
import { walletService } from '../services/wallet.js';
import { createLogger } from '../services/logger.js';

const logger = createLogger('MasterXeroApiV1');
export const apiV1Router = Router();

interface V1AuthContext {
  authMode: 'MASTER' | 'CLIENT';
  clientId?: string;
  boundUserId?: string;
  scopes: string[];
}

interface AuthedV1Request extends Request {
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

export async function requireV1ApiAuth(req: AuthedV1Request, res: Response, next: NextFunction): Promise<void> {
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

  if (masterKey && timingSafeSha256Equal(providedKey, masterKey)) {
    req.v1Auth = {
      authMode: 'MASTER',
      scopes: ['read', 'order', 'wallet', 'stats'],
    };
    next();
    return;
  }

  try {
    const providedHash = crypto.createHash('sha256').update(providedKey, 'utf8').digest('hex');
    const row = await db.queryRow<{
      id: string;
      user_id: string;
      key_hash: string;
      scopes: string;
      is_active: boolean;
    }>(
      'SELECT id, user_id, key_hash, scopes, is_active FROM api_clients WHERE key_hash = $1 AND is_active = TRUE',
      [providedHash]
    );

    if (row && timingSafeSha256Equal(providedHash, row.key_hash)) {
      req.v1Auth = {
        authMode: 'CLIENT',
        clientId: row.id,
        boundUserId: row.user_id,
        scopes: String(row.scopes || 'read,order')
          .split(',')
          .map(s => s.trim())
          .filter(Boolean),
      };
      void db
        .query('UPDATE api_clients SET last_used_at = CURRENT_TIMESTAMP WHERE id = $1', [row.id])
        .catch(() => {});
      next();
      return;
    }
  } catch (err: any) {
    logger.warn('API V1 client key lookup error', { error: err?.message });
  }

  res.status(401).json({
    ok: false,
    error: 'Unauthorized: invalid or revoked MASTER XERO API key.',
  });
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

function stripFamilySearchMetadata<T extends { searchText?: string }>(fam: T): Omit<T, 'searchText'> {
  const { searchText: _omit, ...rest } = fam;
  return rest;
}

// =============================================================================
// API V1 MANIFEST
// =============================================================================

apiV1Router.get('/', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    api: 'MASTER XERO API V1',
    version: '1.0.0',
    architecture: 'Website -> MASTER XERO API -> Backend Services -> Supplier Router -> Suppliers',
    endpoints: {
      public: [
        'GET /api/v1/categories',
        'GET /api/v1/products',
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
// PUBLIC CATALOG, CATEGORIES, SEARCH & QUOTE (ZERO SUPPLIER METADATA)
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

    const sanitizedFamilies = resPage.families.map(stripFamilySearchMetadata);
    res.json({
      ok: true,
      page,
      pageSize,
      totalFamilies: resPage.total,
      totalPages: resPage.totalPages,
      families: sanitizedFamilies,
      ...(flatMode ? { plans: sanitizedFamilies.flatMap(f => f.plans) } : {}),
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

apiV1Router.get('/search', async (req: Request, res: Response) => {
  try {
    const query =
      typeof req.query.q === 'string'
        ? req.query.q.trim()
        : typeof req.query.query === 'string'
          ? req.query.query.trim()
          : '';
    if (query.length > 120) {
      res.status(400).json({ ok: false, error: 'Search query must be 120 characters or fewer.' });
      return;
    }
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : undefined;
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(String(req.query.pageSize || '12'), 10) || 12));

    const results = await catalogFamilyService.searchFamilies(query, page, pageSize, categoryId);
    res.json({
      ok: true,
      query: results.query,
      page,
      pageSize,
      total: results.total,
      totalPages: results.totalPages,
      families: results.families.map(stripFamilySearchMetadata),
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

apiV1Router.post('/order', requireV1ApiAuth, async (req: AuthedV1Request, res: Response) => {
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
      if (typeof customerEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
        res.status(400).json({ ok: false, error: 'Invalid customerEmail format.' });
        return;
      }
    }

    const result = await orderService.checkout({
      userId,
      productId: productId.trim(),
      quantity: cleanQty,
      customerEmail: typeof customerEmail === 'string' && customerEmail.trim() ? customerEmail.trim() : undefined,
      idempotencyKey:
        typeof idempotencyKey === 'string' && idempotencyKey.trim()
          ? idempotencyKey.trim()
          : `API_V1_${userId}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      expectedUnitPrice:
        typeof expectedUnitPrice === 'string' && expectedUnitPrice.trim() ? expectedUnitPrice.trim() : undefined,
    });

    res.status(result.success ? 200 : 400).json({
      ok: result.success,
      order: {
        orderId: result.orderId,
        status: result.status,
        deliveredItems: result.deliveredItems,
        message: result.message,
      },
    });
  } catch (err: any) {
    const msg = String(err?.message || 'Order execution failed');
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

apiV1Router.get('/order', requireV1ApiAuth, handleGetSingleOrder);
apiV1Router.get('/order/:id', requireV1ApiAuth, handleGetSingleOrder);

apiV1Router.get('/orders', requireV1ApiAuth, async (req: AuthedV1Request, res: Response) => {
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

apiV1Router.get('/wallet', requireV1ApiAuth, async (req: AuthedV1Request, res: Response) => {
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

apiV1Router.get('/stats', requireV1ApiAuth, async (req: AuthedV1Request, res: Response) => {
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

    res.json({
      ok: true,
      store: {
        categoriesCount: categories.length,
        familiesCount: famCounts.totalFamilies,
        plansCount: famCounts.totalPlans,
      },
      ...(userSummary ? { account: userSummary } : {}),
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});
