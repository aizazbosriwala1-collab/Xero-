import crypto from 'crypto';
import Decimal from 'decimal.js';
import {
  SupplierRawProduct,
  SupplierOrderPayload,
  SupplierOrderResponse,
  SupplierOrderLookupResult,
  SupplierReadOnlyDiagnosticResult,
} from './supplier.js';
import { createLogger } from './logger.js';

const driverLogger = createLogger('SupplierDriver');

export interface DriverContext {
  supplierId: string;
  supplierName: string;
  baseUrl: string;
  apiKey?: string;
  webhookSecret?: string;
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>;
  /** Delegate bridge for primary live driver */
  delegates?: {
    getBalanceDetailed: () => Promise<{
      ok: boolean;
      httpStatus: number;
      balanceUsdt?: Decimal;
      currency: string;
      error?: string;
    }>;
    fetchLiveProductsDetailed: () => Promise<{
      ok: boolean;
      httpStatus: number;
      products: SupplierRawProduct[];
      error?: string;
    }>;
    placeOrderDirect: (payload: SupplierOrderPayload, endpointBase: string) => Promise<SupplierOrderResponse>;
    lookupOrderReadOnly: (params: {
      supplierOrderRef?: string | null;
      idempotencyKey?: string | null;
    }) => Promise<SupplierOrderLookupResult>;
    runReadOnlyDiagnostic: (submittedOrderRef?: string) => Promise<SupplierReadOnlyDiagnosticResult>;
  };
}

export interface DriverHealthResult {
  ok: boolean;
  apiStatus: 'Healthy' | 'Warning' | 'Failed' | 'Offline';
  latencyMs: number;
  message: string;
  integrated: boolean;
}

export interface DriverBalanceResult {
  ok: boolean;
  balanceUsdt?: string;
  currency: string;
  latencyMs: number;
  error?: string;
  integrated: boolean;
}

export interface DriverCatalogResult {
  ok: boolean;
  products: SupplierRawProduct[];
  latencyMs: number;
  error?: string;
  integrated: boolean;
}

export interface DriverPriceSyncResult {
  ok: boolean;
  updatedItems: Array<{ supplierProductId: string; costUsdt: string }>;
  latencyMs: number;
  error?: string;
  integrated: boolean;
}

export interface DriverStockCheckResult {
  ok: boolean;
  inStock: boolean;
  stock: number;
  isUnlimited: boolean;
  latencyMs: number;
  error?: string;
  integrated: boolean;
}

export interface DriverQuoteResult {
  ok: boolean;
  supplierProductId: string;
  quantity: number;
  unitCostUsdt?: string;
  totalCostUsdt?: string;
  currency: string;
  inStock: boolean;
  availableStock?: number;
  isUnlimited?: boolean;
  latencyMs: number;
  source: 'LIVE_QUOTE_API' | 'LIVE_CATALOG' | 'UNAVAILABLE';
  error?: string;
  integrated: boolean;
}

export interface DriverDiagnosticsResult {
  ok: boolean;
  driverKey: string;
  supplierId: string;
  integrated: boolean;
  apiStatus: 'Healthy' | 'Warning' | 'Failed' | 'Offline';
  latencyMs: number;
  checks: Array<{
    name: string;
    ok: boolean;
    status?: 'PASS' | 'WARNING' | 'FAIL';
    detail: string;
  }>;
  rawReadOnlyDiag?: SupplierReadOnlyDiagnosticResult;
}

/**
 * Unified Pluggable Supplier Driver Interface.
 * All current and future suppliers (Main Supplier, VenteBot, NyStore, Cuppon'sHub, ZFour, etc.)
 * expose the same operational contract to Master Xero.
 */
export interface ISupplierDriver {
  readonly driverKey: string;
  readonly displayName: string;
  readonly isLiveImplemented: boolean;

  healthCheck(ctx: DriverContext): Promise<DriverHealthResult>;
  balanceCheck(ctx: DriverContext): Promise<DriverBalanceResult>;
  catalogSync(ctx: DriverContext): Promise<DriverCatalogResult>;
  priceSync(ctx: DriverContext): Promise<DriverPriceSyncResult>;
  stockCheck(ctx: DriverContext, supplierProductId: string): Promise<DriverStockCheckResult>;
  quote(ctx: DriverContext, params: { supplierProductId: string | number; quantity: number }): Promise<DriverQuoteResult>;
  purchase(ctx: DriverContext, payload: SupplierOrderPayload): Promise<SupplierOrderResponse>;
  orderRecovery(
    ctx: DriverContext,
    params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult>;
  diagnostics(ctx: DriverContext): Promise<DriverDiagnosticsResult>;
}

const DELIVERED_STATUS_SET = new Set([
  'completed',
  'complete',
  'delivered',
  'fulfilled',
  'done',
  'success',
  'ok',
  'processed',
  'ready',
  'replayed',
]);

const PENDING_INVITE_SET = new Set(['pending_invite', 'awaiting_invite']);
const IN_PROGRESS_SET = new Set(['pending', 'processing', 'queued', 'in_progress']);
const FAILED_STATUS_SET = new Set([
  'failed',
  'failed_no_charge',
  'rejected',
  'cancelled',
  'canceled',
  'expired',
  'refunded',
]);

function hasNonBenignErrorCode(errorCode: unknown): boolean {
  if (errorCode === undefined || errorCode === null) return false;
  const norm = String(errorCode).trim().toLowerCase();
  return norm.length > 0 && norm !== 'none' && norm !== 'null' && norm !== 'ok' && norm !== '0';
}

function unwrapEnvelope(data: any): any {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const nested =
    (data.order && typeof data.order === 'object' && !Array.isArray(data.order) && data.order) ||
    (data.data && typeof data.data === 'object' && !Array.isArray(data.data) && data.data) ||
    (data.result && typeof data.result === 'object' && !Array.isArray(data.result) && data.result);
  if (!nested) return data;
  return { ...data, ...nested };
}

export function parseSafeDecimal(val: unknown, fallback = 0): Decimal {
  if (val instanceof Decimal) {
    return val.isFinite() ? val : new Decimal(fallback);
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? new Decimal(val) : new Decimal(fallback);
  }
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    const candidate = obj.available ?? obj.amount ?? obj.balance ?? obj.usdt ?? obj.value ?? obj.total;
    if (candidate !== undefined && candidate !== val) {
      return parseSafeDecimal(candidate, fallback);
    }
    return new Decimal(fallback);
  }
  if (typeof val === 'string') {
    const cleaned = val
      .trim()
      .replace(/,/g, '')
      .replace(/^[$€£¥]+/, '')
      .replace(/\s*(usdt|usd|tether)$/i, '')
      .trim();
    if (/^[+-]?\d+(?:\.\d+)?$/.test(cleaned)) {
      try {
        const d = new Decimal(cleaned);
        return d.isFinite() ? d : new Decimal(fallback);
      } catch {
        return new Decimal(fallback);
      }
    }
  }
  return new Decimal(fallback);
}

function normalizeDeliveryArray(val: unknown): string[] {
  if (val === undefined || val === null) return [];
  if (Array.isArray(val)) {
    return val
      .map((item: any) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          return Object.keys(item).length > 0 ? JSON.stringify(item) : '';
        }
        if (typeof item === 'number' || typeof item === 'boolean') return String(item);
        return '';
      })
      .filter((s: string) => s.trim().length > 0);
  }
  if (typeof val === 'string') return val.trim().length > 0 ? [val] : [];
  if (typeof val === 'object') {
    return Object.keys(val as Record<string, unknown>).length > 0 ? [JSON.stringify(val)] : [];
  }
  if (typeof val === 'number' || typeof val === 'boolean') return [String(val)];
  return [];
}

function extractDriverDeliveredItems(data: any): string[] {
  if (!data || typeof data !== 'object') return [];
  const containers: any[] = [];
  const seen = new Set<any>();
  const push = (obj: any) => {
    if (obj && typeof obj === 'object' && !Array.isArray(obj) && !seen.has(obj)) {
      seen.add(obj);
      containers.push(obj);
    }
  };
  push(unwrapEnvelope(data));
  push(data);
  push(data.order);
  push(data.data);
  push(data.result);
  push(data.delivery);

  const keys = [
    'delivered_items',
    'deliveredItems',
    'delivered_products',
    'deliveredProducts',
    'products',
    'items',
    'credentials',
    'accounts',
    'account',
    'account_details',
    'delivered',
    'delivery_content',
    'deliveryContent',
    'license_keys',
    'licenseKeys',
    'license_key',
    'licenseKey',
    'licenses',
    'license',
    'keys',
    'codes',
    'code',
    'vouchers',
    'voucher',
    'coupons',
    'coupon',
    'pins',
    'secrets',
    'secret',
    'credential',
    'content',
    'access',
    'invite_link',
    'inviteLink',
  ];

  for (const c of containers) {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(c, k)) {
        const extracted = normalizeDeliveryArray(c[k]);
        if (extracted.length > 0) return extracted;
      }
    }
    for (const directKey of ['delivery', 'result']) {
      const val = c[directKey];
      if (typeof val === 'string' || Array.isArray(val)) {
        const extracted = normalizeDeliveryArray(val);
        if (extracted.length > 0) return extracted;
      }
    }
  }
  return [];
}

function extractDriverOrderRef(record: any, fallback?: any): string | undefined {
  const candidate =
    record?.order_ref ??
    record?.ref ??
    record?.reference ??
    record?.order_id ??
    record?.orderId ??
    record?.order_no ??
    record?.orderNo ??
    record?.id ??
    fallback?.order_ref ??
    fallback?.ref ??
    fallback?.reference ??
    fallback?.order_id ??
    fallback?.orderId ??
    fallback?.id;
  if (candidate === undefined || candidate === null) return undefined;
  const trimmed = String(candidate).trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function extractDriverProofFiles(data: any): string[] {
  if (!data || typeof data !== 'object') return [];
  const containers: any[] = [];
  const seen = new Set<any>();
  const push = (obj: any) => {
    if (obj && typeof obj === 'object' && !Array.isArray(obj) && !seen.has(obj)) {
      seen.add(obj);
      containers.push(obj);
    }
  };
  push(unwrapEnvelope(data));
  push(data);
  push(data.order);
  push(data.data);
  push(data.result);
  push(data.delivery);

  const proofKeys = [
    'proof_files',
    'proofFiles',
    'proof_urls',
    'proofUrls',
    'proof_url',
    'proofUrl',
    'proofs',
    'proof',
    'receipt_url',
    'receiptUrl',
    'evidence_urls',
    'evidenceUrls',
    'evidence_url',
    'evidenceUrl',
    'attachments',
    'files',
  ];

  const collected: string[] = [];
  const dedup = new Set<string>();
  const addEntry = (raw: string) => {
    const clean = raw.trim();
    if (clean && !dedup.has(clean)) {
      dedup.add(clean);
      collected.push(clean);
    }
  };

  const formatItem = (item: any) => {
    if (!item) return;
    if (typeof item === 'string') {
      addEntry(item);
      return;
    }
    if (typeof item === 'object') {
      const url = item.url ?? item.file_url ?? item.fileUrl ?? item.link ?? item.download_url ?? item.downloadUrl ?? item.path;
      const name = item.name ?? item.filename ?? item.file_name ?? item.title;
      const fileId = item.file_id ?? item.fileId ?? item.id;
      if (typeof url === 'string' && url.trim()) {
        addEntry(name ? `${String(name).trim()}: ${url.trim()}` : url.trim());
      } else if (typeof fileId === 'string' && fileId.trim()) {
        addEntry(name ? `${String(name).trim()} (${fileId.trim()})` : fileId.trim());
      } else if (Object.keys(item).length > 0) {
        addEntry(JSON.stringify(item));
      }
    }
  };

  for (const c of containers) {
    for (const k of proofKeys) {
      if (Object.prototype.hasOwnProperty.call(c, k)) {
        const val = c[k];
        if (Array.isArray(val)) {
          val.forEach(formatItem);
        } else {
          formatItem(val);
        }
      }
    }
  }
  return collected;
}

export function mergeProofFilesIntoDeliveredItems(deliveredItems: string[], proofFiles: string[]): string[] {
  if (!proofFiles || proofFiles.length === 0) return deliveredItems;
  const result = [...deliveredItems];
  const existing = new Set(result.map(s => s.trim()));
  for (const pf of proofFiles) {
    const label = pf.toLowerCase().startsWith('proof:') ? pf : `Proof: ${pf}`;
    if (!existing.has(label) && !existing.has(pf)) {
      existing.add(label);
      result.push(label);
    }
  }
  return result;
}

/**
 * Live Authoritative Driver: AiToolShop Reseller v1 (Main Supplier)
 */
export class AiToolShopDriver implements ISupplierDriver {
  public readonly driverKey = 'aitoolshop';
  public readonly displayName = 'Main Supplier (AiToolShop v1)';
  public readonly isLiveImplemented = true;

  public async healthCheck(ctx: DriverContext): Promise<DriverHealthResult> {
    const started = Date.now();
    if (!ctx.delegates) {
      return {
        ok: false,
        apiStatus: 'Failed',
        latencyMs: Date.now() - started,
        message: 'Driver delegates unavailable',
        integrated: true,
      };
    }
    const bal = await ctx.delegates.getBalanceDetailed();
    const latencyMs = Date.now() - started;
    if (bal.ok) {
      return {
        ok: true,
        apiStatus: latencyMs > 3000 ? 'Warning' : 'Healthy',
        latencyMs,
        message: `Connected (${bal.balanceUsdt?.toFixed(2) || '0.00'} ${bal.currency})`,
        integrated: true,
      };
    }
    return {
      ok: false,
      apiStatus: bal.error?.includes('not configured') ? 'Warning' : 'Failed',
      latencyMs,
      message: bal.error || `HTTP ${bal.httpStatus}`,
      integrated: true,
    };
  }

  public async balanceCheck(ctx: DriverContext): Promise<DriverBalanceResult> {
    const started = Date.now();
    if (!ctx.delegates) {
      return { ok: false, currency: 'USDT', latencyMs: 0, error: 'Driver delegates unavailable', integrated: true };
    }
    const bal = await ctx.delegates.getBalanceDetailed();
    return {
      ok: bal.ok,
      balanceUsdt: bal.balanceUsdt?.toFixed(4),
      currency: bal.currency,
      latencyMs: Date.now() - started,
      error: bal.error,
      integrated: true,
    };
  }

  public async catalogSync(ctx: DriverContext): Promise<DriverCatalogResult> {
    const started = Date.now();
    if (!ctx.delegates) {
      return { ok: false, products: [], latencyMs: 0, error: 'Driver delegates unavailable', integrated: true };
    }
    const res = await ctx.delegates.fetchLiveProductsDetailed();
    return {
      ok: res.ok,
      products: res.products,
      latencyMs: Date.now() - started,
      error: res.error,
      integrated: true,
    };
  }

  public async priceSync(ctx: DriverContext): Promise<DriverPriceSyncResult> {
    const started = Date.now();
    const cat = await this.catalogSync(ctx);
    return {
      ok: cat.ok,
      updatedItems: cat.products.map(p => ({
        supplierProductId: String(p.id),
        costUsdt: new Decimal(p.your_cost ?? p.price_usdt ?? 0).toFixed(4),
      })),
      latencyMs: Date.now() - started,
      error: cat.error,
      integrated: true,
    };
  }

  public async stockCheck(ctx: DriverContext, supplierProductId: string): Promise<DriverStockCheckResult> {
    const started = Date.now();
    const cat = await this.catalogSync(ctx);
    if (!cat.ok) {
      return {
        ok: false,
        inStock: false,
        stock: 0,
        isUnlimited: false,
        latencyMs: Date.now() - started,
        error: cat.error,
        integrated: true,
      };
    }
    const found = cat.products.find(p => String(p.id) === String(supplierProductId));
    if (!found) {
      return {
        ok: true,
        inStock: false,
        stock: 0,
        isUnlimited: false,
        latencyMs: Date.now() - started,
        error: 'Product not listed in supplier response',
        integrated: true,
      };
    }
    const stock = Number(found.stock ?? found.stock_quantity ?? 0);
    const isUnlimited = Boolean(found.is_unlimited || stock > 1000);
    return {
      ok: true,
      inStock: isUnlimited || stock > 0,
      stock: Number.isFinite(stock) ? stock : 0,
      isUnlimited,
      latencyMs: Date.now() - started,
      integrated: true,
    };
  }

  public async quote(
    ctx: DriverContext,
    params: { supplierProductId: string | number; quantity: number }
  ): Promise<DriverQuoteResult> {
    const started = Date.now();
    const qty = Math.max(1, Math.floor(params.quantity || 1));
    const pid = String(params.supplierProductId);
    const cat = await this.catalogSync(ctx);
    if (!cat.ok) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: cat.error,
        integrated: true,
      };
    }
    const found = cat.products.find(p => String(p.id) === pid);
    if (!found) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'LIVE_CATALOG',
        error: 'Product not listed in supplier catalog',
        integrated: true,
      };
    }
    const unitCost = new Decimal(found.your_cost ?? found.price_usdt ?? 0);
    const stock = Number(found.stock ?? found.stock_quantity ?? 0);
    const isUnlimited = Boolean(found.is_unlimited || stock > 1000);
    const inStock = isUnlimited || stock >= qty;
    return {
      ok: true,
      supplierProductId: pid,
      quantity: qty,
      unitCostUsdt: unitCost.toFixed(4),
      totalCostUsdt: unitCost.times(qty).toFixed(4),
      currency: 'USDT',
      inStock,
      availableStock: Number.isFinite(stock) ? stock : 0,
      isUnlimited,
      latencyMs: Date.now() - started,
      source: 'LIVE_CATALOG',
      integrated: true,
    };
  }

  public async purchase(ctx: DriverContext, payload: SupplierOrderPayload): Promise<SupplierOrderResponse> {
    if (!ctx.delegates) {
      return {
        success: false,
        status: 'failed',
        error_code: 'SUPPLIER_UNAVAILABLE',
        message: 'Driver delegates unavailable',
      };
    }
    return await ctx.delegates.placeOrderDirect(payload, ctx.baseUrl);
  }

  public async orderRecovery(
    ctx: DriverContext,
    params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult> {
    if (!ctx.delegates) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'NONE',
        status: 'error',
        delivered_items: [],
        error_code: 'DRIVER_UNAVAILABLE',
      };
    }
    return await ctx.delegates.lookupOrderReadOnly(params);
  }

  public async diagnostics(ctx: DriverContext): Promise<DriverDiagnosticsResult> {
    const started = Date.now();
    if (!ctx.delegates) {
      return {
        ok: false,
        driverKey: this.driverKey,
        supplierId: ctx.supplierId,
        integrated: true,
        apiStatus: 'Failed',
        latencyMs: 0,
        checks: [{ name: 'Driver Context', ok: false, detail: 'Missing driver delegates' }],
      };
    }
    const diag = await ctx.delegates.runReadOnlyDiagnostic();
    const ok = diag.balanceCheck.ok && diag.productsCheck.ok;
    return {
      ok,
      driverKey: this.driverKey,
      supplierId: ctx.supplierId,
      integrated: true,
      apiStatus: ok ? 'Healthy' : 'Failed',
      latencyMs: Date.now() - started,
      checks: [
        {
          name: 'Balance API',
          ok: diag.balanceCheck.ok,
          detail: diag.balanceCheck.ok
            ? `${diag.balanceCheck.balanceUsdt} ${diag.balanceCheck.currency}`
            : diag.balanceCheck.error || `HTTP ${diag.balanceCheck.httpStatus}`,
        },
        {
          name: 'Catalog Mirror API',
          ok: diag.productsCheck.ok,
          detail: diag.productsCheck.ok
            ? `${diag.productsCheck.activeInStockCount}/${diag.productsCheck.totalCount} active in-stock`
            : diag.productsCheck.error || `HTTP ${diag.productsCheck.httpStatus}`,
        },
        {
          name: 'Order Recovery Lookup',
          ok: diag.ordersListCheck.ok,
          detail: diag.ordersListCheck.ok
            ? `${diag.ordersListCheck.count} recent orders readable`
            : diag.ordersListCheck.error || `HTTP ${diag.ordersListCheck.httpStatus}`,
        },
      ],
      rawReadOnlyDiag: diag,
    };
  }
}

/**
 * Shared Base Driver for External Reseller APIs (VenteBot, NyStore, Cuppon'sHub, ZFour).
 * Provides strict Bearer auth, idempotency headers, GET /balance, GET /products,
 * GET /quote (with live catalog fallback), POST /order, GET /orders/lookup recovery,
 * and extensible hooks for supplier-specific capabilities (proof files, webhooks, inventory, tracking).
 */
export abstract class BaseExternalResellerDriver implements ISupplierDriver {
  public abstract readonly driverKey: string;
  public abstract readonly displayName: string;
  protected abstract readonly envPrefix: string;
  public readonly isLiveImplemented = true;

  protected isPlaceholderEndpoint(baseUrl: string): boolean {
    const clean = String(baseUrl || '').trim().toLowerCase();
    return !clean || /\.(example|invalid)(?:[:/]|$)/i.test(clean);
  }

  protected hasCredentialsAndEndpoint(ctx: DriverContext): { ready: boolean; reason?: string } {
    if (this.isPlaceholderEndpoint(ctx.baseUrl) && !ctx.fetchFn) {
      return { ready: false, reason: `${this.displayName} API endpoint (${this.envPrefix}_BASE_URL) not configured yet.` };
    }
    if (this.isPlaceholderEndpoint(ctx.baseUrl) && !ctx.apiKey) {
      return {
        ready: false,
        reason: `${this.displayName} endpoint/credentials (${this.envPrefix}_BASE_URL / ${this.envPrefix}_API_KEY) not configured yet.`,
      };
    }
    if (!ctx.apiKey && !ctx.fetchFn) {
      return { ready: false, reason: `${this.envPrefix}_API_KEY not configured.` };
    }
    return { ready: true };
  }

  protected buildHeaders(ctx: DriverContext, extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(extra || {}),
    };
    if (ctx.apiKey) {
      headers['Authorization'] = `Bearer ${ctx.apiKey}`;
    }
    return headers;
  }

  protected async doFetch(
    ctx: DriverContext,
    path: string,
    init: RequestInit,
    timeoutMs = 10000
  ): Promise<Response> {
    const fetchImpl = ctx.fetchFn || fetch;
    const base = ctx.baseUrl.replace(/\/+$/, '');
    const url = path.startsWith('http') ? path : `${base}${path.startsWith('/') ? path : `/${path}`}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, {
        ...init,
        signal: init.signal || controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  protected normalizeRawProduct(p: any): SupplierRawProduct {
    const id = p?.id ?? p?.service_id ?? p?.serviceId ?? p?.product_id ?? p?.sku ?? p?.code ?? '';
    const name = String(p?.name ?? p?.title ?? p?.product_name ?? p?.service_name ?? 'Unnamed Product').trim();
    const description = String(p?.description ?? p?.details ?? '');
    const cost =
      p?.your_cost ??
      p?.reseller_price ??
      p?.wholesale_price ??
      p?.cost_usdt ??
      p?.cost ??
      p?.price_usdt ??
      p?.price ??
      0;
    const price = p?.price_usdt ?? p?.price ?? cost ?? 0;
    const stockRaw = p?.stock ?? p?.stock_quantity ?? p?.available_stock ?? p?.available_quantity ?? p?.qty ?? 0;
    const stock = Number.isFinite(Number(stockRaw)) ? Number(stockRaw) : 0;
    const isUnlimited = Boolean(p?.is_unlimited ?? p?.unlimited ?? stock > 1000);
    const requiresEmail = Boolean(p?.requires_email ?? p?.email_required);
    const type = String(p?.type ?? p?.delivery_type ?? (requiresEmail ? 'invite' : 'account'));
    const duration = String(p?.duration ?? p?.validity ?? '1 Month');
    const warranty = String(p?.warranty ?? p?.warranty_summary ?? 'Full duration replacement warranty');

    return {
      id,
      name,
      description,
      your_cost: cost,
      price_usdt: price,
      stock,
      stock_quantity: stock,
      is_unlimited: isUnlimited,
      requires_email: requiresEmail,
      type,
      duration,
      warranty,
      category: p?.category ?? p?.category_name,
    };
  }

  protected enhancePurchaseResponse(res: SupplierOrderResponse, _data: any): SupplierOrderResponse {
    return res;
  }

  protected enhanceLookupResult(res: SupplierOrderLookupResult, _data: any): SupplierOrderLookupResult {
    return res;
  }

  protected async fallbackOrderRecovery(
    _ctx: DriverContext,
    _params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult | null> {
    return null;
  }

  protected async getExtraDiagnosticChecks(
    _ctx: DriverContext,
    _firstProduct?: SupplierRawProduct
  ): Promise<Array<{ name: string; ok: boolean; detail: string }>> {
    return [];
  }

  protected getRecoveryCheckTitle(): string {
    return 'Order Recovery (GET /orders/lookup)';
  }

  public async healthCheck(ctx: DriverContext): Promise<DriverHealthResult> {
    const started = Date.now();
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        apiStatus: 'Offline',
        latencyMs: Date.now() - started,
        message: readiness.reason || `${this.displayName} credentials not configured`,
        integrated: true,
      };
    }

    const bal = await this.balanceCheck(ctx);
    const latencyMs = Date.now() - started;
    if (bal.ok) {
      return {
        ok: true,
        apiStatus: latencyMs > 3000 ? 'Warning' : 'Healthy',
        latencyMs,
        message: `Connected (${bal.balanceUsdt || '0.00'} ${bal.currency})`,
        integrated: true,
      };
    }

    return {
      ok: false,
      apiStatus: bal.error?.includes('not configured') ? 'Warning' : 'Failed',
      latencyMs,
      message: bal.error || `${this.displayName} unreachable`,
      integrated: true,
    };
  }

  public async balanceCheck(ctx: DriverContext): Promise<DriverBalanceResult> {
    const started = Date.now();
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        currency: 'USDT',
        latencyMs: Date.now() - started,
        error: readiness.reason,
        integrated: true,
      };
    }

    try {
      const res = await this.doFetch(
        ctx,
        '/balance',
        { method: 'GET', headers: this.buildHeaders(ctx) },
        8000
      );
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!res.ok) {
        return {
          ok: false,
          currency: 'USDT',
          latencyMs: Date.now() - started,
          error: data?.message || `HTTP ${res.status}`,
          integrated: true,
        };
      }
      if (!data || typeof data !== 'object' || data.success === false) {
        return {
          ok: false,
          currency: 'USDT',
          latencyMs: Date.now() - started,
          error: data?.message || 'MALFORMED_JSON',
          integrated: true,
        };
      }

      const unwrapped = unwrapEnvelope(data);
      const rawBal =
        unwrapped.balance ??
        unwrapped.balance_usdt ??
        unwrapped.available_balance ??
        unwrapped.available ??
        unwrapped.wallet_balance ??
        data.balance ??
        data.balance_usdt ??
        0;
      const balance = parseSafeDecimal(rawBal, 0);
      return {
        ok: true,
        balanceUsdt: balance.toFixed(4),
        currency: String(unwrapped.currency || data.currency || 'USDT'),
        latencyMs: Date.now() - started,
        integrated: true,
      };
    } catch (err: any) {
      return {
        ok: false,
        currency: 'USDT',
        latencyMs: Date.now() - started,
        error: err?.message || 'NETWORK_ERROR',
        integrated: true,
      };
    }
  }

  public async catalogSync(ctx: DriverContext): Promise<DriverCatalogResult> {
    const started = Date.now();
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        products: [],
        latencyMs: Date.now() - started,
        error: readiness.reason,
        integrated: true,
      };
    }

    try {
      const res = await this.doFetch(
        ctx,
        '/products',
        { method: 'GET', headers: this.buildHeaders(ctx) },
        12000
      );
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!res.ok) {
        return {
          ok: false,
          products: [],
          latencyMs: Date.now() - started,
          error: data?.message || `HTTP ${res.status}`,
          integrated: true,
        };
      }
      if (!data || typeof data !== 'object' || data.success === false) {
        return {
          ok: false,
          products: [],
          latencyMs: Date.now() - started,
          error: (data && typeof data === 'object' && data.message) ? String(data.message) : 'MALFORMED_JSON',
          integrated: true,
        };
      }

      const rawArr: any[] = Array.isArray(data)
        ? data
        : Array.isArray(data.services)
          ? data.services
          : Array.isArray(data.products)
            ? data.products
            : Array.isArray(data.data)
              ? data.data
              : Array.isArray(data.data?.services)
                ? data.data.services
                : Array.isArray(data.data?.products)
                  ? data.data.products
                  : Array.isArray(data.data?.items)
                    ? data.data.items
                    : Array.isArray(data.result?.services)
                      ? data.result.services
                      : Array.isArray(data.result?.products)
                        ? data.result.products
                        : Array.isArray(data.result?.items)
                          ? data.result.items
                          : Array.isArray(data.catalog)
                            ? data.catalog
                            : Array.isArray(data.items)
                              ? data.items
                              : [];

      const products = rawArr
        .map(p => this.normalizeRawProduct(p))
        .filter(p => String(p.id || '').trim().length > 0);

      return {
        ok: true,
        products,
        latencyMs: Date.now() - started,
        integrated: true,
      };
    } catch (err: any) {
      return {
        ok: false,
        products: [],
        latencyMs: Date.now() - started,
        error: err?.message || 'NETWORK_ERROR',
        integrated: true,
      };
    }
  }

  public async priceSync(ctx: DriverContext): Promise<DriverPriceSyncResult> {
    const started = Date.now();
    const cat = await this.catalogSync(ctx);
    return {
      ok: cat.ok,
      updatedItems: cat.products.map(p => ({
        supplierProductId: String(p.id),
        costUsdt: parseSafeDecimal(p.your_cost ?? p.price_usdt ?? 0, 0).toFixed(4),
      })),
      latencyMs: Date.now() - started,
      error: cat.error,
      integrated: true,
    };
  }

  public async stockCheck(ctx: DriverContext, supplierProductId: string): Promise<DriverStockCheckResult> {
    const started = Date.now();
    const q = await this.quote(ctx, { supplierProductId, quantity: 1 });
    return {
      ok: q.ok,
      inStock: q.inStock,
      stock: q.availableStock ?? (q.inStock ? 1 : 0),
      isUnlimited: Boolean(q.isUnlimited),
      latencyMs: Date.now() - started,
      error: q.error,
      integrated: true,
    };
  }

  public async quote(
    ctx: DriverContext,
    params: { supplierProductId: string | number; quantity: number }
  ): Promise<DriverQuoteResult> {
    const started = Date.now();
    const pid = String(params.supplierProductId);
    const qty = Math.max(1, Math.floor(params.quantity || 1));
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: readiness.reason,
        integrated: true,
      };
    }

    try {
      const res = await this.doFetch(
        ctx,
        `/quote?product_id=${encodeURIComponent(pid)}&quantity=${qty}`,
        { method: 'GET', headers: this.buildHeaders(ctx) },
        8000
      );

      if (res.ok) {
        const rawText = await res.text();
        let data: any = null;
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = null;
        }
        if (data && typeof data === 'object' && data.success !== false) {
          const rec = unwrapEnvelope(data);
          const unitRaw = rec.unit_cost ?? rec.unit_price ?? rec.your_cost ?? rec.price_usdt ?? rec.price;
          const totalRaw = rec.total_cost ?? rec.total_price ?? rec.total;
          const hasUnit = unitRaw !== undefined && unitRaw !== null && String(unitRaw).trim() !== '';
          const hasTotal = totalRaw !== undefined && totalRaw !== null && String(totalRaw).trim() !== '';
          const unitDec = hasUnit
            ? parseSafeDecimal(unitRaw, 0)
            : hasTotal
              ? parseSafeDecimal(totalRaw, 0).div(qty)
              : new Decimal(0);
          const totalDec = hasTotal ? parseSafeDecimal(totalRaw, 0) : unitDec.times(qty);
          const stockNum = rec.available_stock ?? rec.stock ?? rec.stock_quantity;
          const parsedStock = stockNum !== undefined ? Number(stockNum) : undefined;
          const isUnlimited = Boolean(rec.is_unlimited || (parsedStock !== undefined && parsedStock > 1000));
          const inStock =
            rec.in_stock !== undefined
              ? Boolean(rec.in_stock)
              : rec.available !== undefined
                ? Boolean(rec.available)
                : isUnlimited || parsedStock === undefined || parsedStock >= qty;

          return {
            ok: true,
            supplierProductId: pid,
            quantity: qty,
            unitCostUsdt: unitDec.toFixed(4),
            totalCostUsdt: totalDec.toFixed(4),
            currency: String(rec.currency || 'USDT'),
            inStock,
            availableStock: parsedStock !== undefined && Number.isFinite(parsedStock) ? parsedStock : undefined,
            isUnlimited,
            latencyMs: Date.now() - started,
            source: 'LIVE_QUOTE_API',
            integrated: true,
          };
        }
      } else if (res.status !== 404 && res.status !== 405 && res.status !== 501) {
        return {
          ok: false,
          supplierProductId: pid,
          quantity: qty,
          currency: 'USDT',
          inStock: false,
          latencyMs: Date.now() - started,
          source: 'UNAVAILABLE',
          error: `HTTP ${res.status}`,
          integrated: true,
        };
      }
    } catch {
      // Fallback cleanly to catalogSync if /quote endpoint is unsupported or unavailable
    }

    const cat = await this.catalogSync(ctx);
    if (!cat.ok) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: cat.error,
        integrated: true,
      };
    }

    const found = cat.products.find(p => String(p.id) === pid);
    if (!found) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'LIVE_CATALOG',
        error: `Product not listed in ${this.displayName} catalog`,
        integrated: true,
      };
    }

    const unitCost = parseSafeDecimal(found.your_cost ?? found.price_usdt ?? 0, 0);
    const stock = Number(found.stock ?? found.stock_quantity ?? 0);
    const isUnlimited = Boolean(found.is_unlimited || stock > 1000);
    return {
      ok: true,
      supplierProductId: pid,
      quantity: qty,
      unitCostUsdt: unitCost.toFixed(4),
      totalCostUsdt: unitCost.times(qty).toFixed(4),
      currency: 'USDT',
      inStock: isUnlimited || stock >= qty,
      availableStock: Number.isFinite(stock) ? stock : 0,
      isUnlimited,
      latencyMs: Date.now() - started,
      source: 'LIVE_CATALOG',
      integrated: true,
    };
  }

  public async purchase(ctx: DriverContext, payload: SupplierOrderPayload): Promise<SupplierOrderResponse> {
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        success: false,
        status: 'failed',
        error_code: !ctx.apiKey ? 'INVALID_API_KEY' : 'SUPPLIER_UNAVAILABLE',
        message: readiness.reason || `${this.displayName} credentials not configured`,
      };
    }

    try {
      const res = await this.doFetch(
        ctx,
        '/order',
        {
          method: 'POST',
          headers: this.buildHeaders(ctx, { 'Idempotency-Key': payload.idempotency_key }),
          body: JSON.stringify(payload),
        },
        15000
      );

      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return {
          success: false,
          status: 'failed',
          error_code: 'UNCERTAIN_MALFORMED_RESPONSE',
          message: `${this.displayName} returned non-JSON or malformed response (HTTP ${res.status}). Requires reconciliation before refunding.`,
        };
      }

      const record = unwrapEnvelope(data);
      const rawStatus = typeof record?.status === 'string'
        ? record.status.trim().toLowerCase()
        : typeof data.status === 'string'
          ? data.status.trim().toLowerCase()
          : '';
      const orderRef = extractDriverOrderRef(record, data);
      const deliveredItems = extractDriverDeliveredItems(data);

      if (res.status === 200 || res.status === 201) {
        if (rawStatus === 'uncertain') {
          return this.enhancePurchaseResponse(
            {
              success: false,
              status: 'failed',
              order_ref: orderRef,
              error_code: 'UNCERTAIN_SUPPLIER_STATUS',
              message: record?.message || data.message || `${this.displayName} returned uncertain order outcome; queued for lookup recovery.`,
              raw: data,
            },
            data
          );
        }

        const explicitFailure =
          data.success === false ||
          record?.success === false ||
          FAILED_STATUS_SET.has(rawStatus) ||
          (rawStatus === 'error' && hasNonBenignErrorCode(record?.error_code ?? data.error_code)) ||
          hasNonBenignErrorCode(record?.error_code ?? data.error_code);

        if (explicitFailure) {
          const defaultErr = rawStatus === 'failed_no_charge' ? 'FAILED_NO_CHARGE' : 'SUPPLIER_REJECTED';
          return this.enhancePurchaseResponse(
            {
              success: false,
              status: 'failed',
              order_ref: orderRef,
              error_code: record?.error_code || data.error_code || defaultErr,
              message: record?.message || data.message || `${this.displayName} rejected order`,
              raw: data,
            },
            data
          );
        }

        if (rawStatus === 'replayed') {
          return this.enhancePurchaseResponse(
            {
              success: true,
              status: 'replayed',
              order_ref: orderRef,
              delivered_items: deliveredItems,
              raw: data,
            },
            data
          );
        }

        if (DELIVERED_STATUS_SET.has(rawStatus)) {
          return this.enhancePurchaseResponse(
            {
              success: true,
              status: 'completed',
              order_ref: orderRef,
              delivered_items: deliveredItems,
              raw: data,
            },
            data
          );
        }

        if (PENDING_INVITE_SET.has(rawStatus)) {
          return this.enhancePurchaseResponse(
            {
              success: true,
              status: 'pending_invite',
              order_ref: orderRef,
              delivered_items: deliveredItems,
              raw: data,
            },
            data
          );
        }

        if (IN_PROGRESS_SET.has(rawStatus)) {
          return this.enhancePurchaseResponse(
            {
              success: true,
              status: 'pending',
              order_ref: orderRef,
              delivered_items: deliveredItems,
              raw: data,
            },
            data
          );
        }

        if (deliveredItems.length > 0 || orderRef) {
          return this.enhancePurchaseResponse(
            {
              success: true,
              status: deliveredItems.length > 0 ? 'completed' : 'pending_invite',
              order_ref: orderRef,
              delivered_items: deliveredItems,
              raw: data,
            },
            data
          );
        }

        const enrichedEmpty = this.enhancePurchaseResponse(
          {
            success: false,
            status: 'failed',
            error_code: 'UNCERTAIN_MALFORMED_RESPONSE',
            message: `${this.displayName} returned 200 without recognized status, order reference, or delivery payload.`,
            raw: data,
          },
          data
        );
        return enrichedEmpty;
      }

      if (res.status === 408 || res.status === 429 || res.status >= 500) {
        const errCode = String(record?.error_code || data.error_code || '').toUpperCase();
        const isDeterministic = [
          'OUT_OF_STOCK',
          'INSUFFICIENT_BALANCE',
          'INVALID_API_KEY',
          'PRODUCT_UNAVAILABLE',
          'INVALID_EMAIL',
          'FAILED_NO_CHARGE',
        ].includes(errCode);
        if (!isDeterministic) {
          return {
            success: false,
            status: 'failed',
            order_ref: orderRef,
            error_code: `UNCERTAIN_HTTP_${res.status}`,
            message:
              record?.message ||
              data.message ||
              `${this.displayName} returned ambiguous HTTP ${res.status}. Requires reconciliation before refunding.`,
            raw: data,
          };
        }
      }

      const errorCode =
        record?.error_code ||
        data.error_code ||
        (res.status === 401 ? 'INVALID_API_KEY' : res.status === 402 ? 'INSUFFICIENT_BALANCE' : 'API_ERROR');
      return {
        success: false,
        status: 'failed',
        order_ref: orderRef,
        error_code: errorCode,
        message: record?.message || data.message || `${this.displayName} order rejected`,
        raw: data,
      };
    } catch (err: any) {
      return {
        success: false,
        status: 'failed',
        error_code: 'UNCERTAIN_TIMEOUT',
        message:
          err?.message || `${this.displayName} purchase timed out or network error. Requires reconciliation before refunding.`,
      };
    }
  }

  protected parseLookupJsonPayload(
    data: any,
    httpStatus: number,
    lookupMethod: SupplierOrderLookupResult['lookupMethod'],
    params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): SupplierOrderLookupResult {
    const record = unwrapEnvelope(data);
    const rawStatusRaw =
      record?.status ?? record?.tracking_status ?? record?.fulfillment_status ?? data.status ?? data.tracking_status;
    const rawStatus = typeof rawStatusRaw === 'string' ? rawStatusRaw.trim().toLowerCase() : '';
    const orderRef = extractDriverOrderRef(record, data) || params.supplierOrderRef || undefined;
    const idempotencyKey = record?.idempotency_key || data?.idempotency_key || params.idempotencyKey || undefined;
    const deliveredItems = extractDriverDeliveredItems(data);

    if (data.found === false || record?.found === false || rawStatus === 'not_found') {
      return this.enhanceLookupResult(
        {
          ok: true,
          found: false,
          httpStatus,
          lookupMethod,
          status: 'not_found',
          delivered_items: [],
          error_code: record?.error_code || data.error_code || 'ORDER_NOT_FOUND',
          message: record?.message || data.message || `Order not found at ${this.displayName}`,
          raw: data,
        },
        data
      );
    }

    if (rawStatus === 'uncertain') {
      return this.enhanceLookupResult(
        {
          ok: true,
          found: true,
          httpStatus,
          lookupMethod,
          status: 'error',
          order_ref: orderRef,
          idempotency_key: idempotencyKey,
          delivered_items: [],
          error_code: 'UNCERTAIN',
          message:
            record?.message ||
            data.message ||
            `${this.displayName} reported status=uncertain; keep UNCERTAIN under review without reorder or refund.`,
          raw: data,
        },
        data
      );
    }

    if (
      rawStatus === 'failed_no_charge' ||
      FAILED_STATUS_SET.has(rawStatus) ||
      data.success === false ||
      record?.success === false ||
      (rawStatus === 'error' && hasNonBenignErrorCode(record?.error_code ?? data.error_code))
    ) {
      const errCode =
        record?.error_code ||
        data.error_code ||
        (rawStatus === 'failed_no_charge' ? 'FAILED_NO_CHARGE' : 'SUPPLIER_FAILED');
      return this.enhanceLookupResult(
        {
          ok: true,
          found: true,
          httpStatus,
          lookupMethod,
          status: 'failed',
          order_ref: orderRef,
          idempotency_key: idempotencyKey,
          delivered_items: [],
          error_code: errCode,
          message:
            record?.message ||
            data.message ||
            (rawStatus === 'failed_no_charge'
              ? `${this.displayName} confirmed failed_no_charge via lookup`
              : `${this.displayName} confirmed order failure`),
          raw: data,
        },
        data
      );
    }

    if (IN_PROGRESS_SET.has(rawStatus) || rawStatus === 'tracked') {
      return this.enhanceLookupResult(
        {
          ok: true,
          found: true,
          httpStatus,
          lookupMethod,
          status: 'pending',
          order_ref: orderRef,
          idempotency_key: idempotencyKey,
          delivered_items: [],
          error_code: 'IN_PROGRESS',
          message: record?.message || data.message || `${this.displayName} order is still in_progress; awaiting completion.`,
          raw: data,
        },
        data
      );
    }

    if (PENDING_INVITE_SET.has(rawStatus)) {
      return this.enhanceLookupResult(
        {
          ok: true,
          found: true,
          httpStatus,
          lookupMethod,
          status: 'pending_invite',
          order_ref: orderRef,
          idempotency_key: idempotencyKey,
          delivered_items: deliveredItems,
          message: record?.message || data.message || 'Order awaiting invite delivery',
          raw: data,
        },
        data
      );
    }

    if (DELIVERED_STATUS_SET.has(rawStatus) || deliveredItems.length > 0) {
      return this.enhanceLookupResult(
        {
          ok: true,
          found: true,
          httpStatus,
          lookupMethod,
          status: 'completed',
          order_ref: orderRef,
          idempotency_key: idempotencyKey,
          delivered_items: deliveredItems,
          message: record?.message || data.message || `${this.displayName} confirmed completed order`,
          raw: data,
        },
        data
      );
    }

    const enriched = this.enhanceLookupResult(
      {
        ok: true,
        found: true,
        httpStatus,
        lookupMethod,
        status: 'error',
        order_ref: orderRef,
        idempotency_key: idempotencyKey,
        delivered_items: [],
        error_code: 'UNCERTAIN_UNRECOGNIZED_STATUS',
        message: `Unrecognized ${this.displayName} lookup status (${rawStatus || 'empty'}); kept UNCERTAIN under review.`,
        raw: data,
      },
      data
    );
    return enriched;
  }

  public async orderRecovery(
    ctx: DriverContext,
    params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult> {
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'NONE',
        status: 'error',
        delivered_items: [],
        error_code: !ctx.apiKey ? 'INVALID_API_KEY' : 'NOT_INTEGRATED',
        message: readiness.reason,
      };
    }

    const qs = new URLSearchParams();
    if (params.supplierOrderRef && params.supplierOrderRef.trim()) {
      qs.set('order_ref', params.supplierOrderRef.trim());
    }
    if (params.idempotencyKey && params.idempotencyKey.trim()) {
      qs.set('idempotency_key', params.idempotencyKey.trim());
    }
    if (!qs.toString()) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'NONE',
        status: 'error',
        delivered_items: [],
        error_code: 'EMPTY_LOOKUP_KEY',
        message: `No order_ref or idempotency_key supplied for ${this.displayName} recovery lookup.`,
      };
    }

    try {
      const res = await this.doFetch(
        ctx,
        `/orders/lookup?${qs.toString()}`,
        { method: 'GET', headers: this.buildHeaders(ctx) },
        10000
      );

      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (res.status === 404 || res.status === 405 || res.status === 501) {
        const fb = await this.fallbackOrderRecovery(ctx, params);
        if (fb) return fb;
      }

      if (res.status === 404) {
        return {
          ok: true,
          found: false,
          httpStatus: 404,
          lookupMethod: 'GET_ORDERS_LOOKUP',
          status: 'not_found',
          delivered_items: [],
          error_code: data?.error_code || 'ORDER_NOT_FOUND',
          message: data?.message || `Order not found at ${this.displayName}`,
          raw: data || undefined,
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          found: false,
          httpStatus: res.status,
          lookupMethod: 'GET_ORDERS_LOOKUP',
          status: 'error',
          delivered_items: [],
          error_code: data?.error_code || `HTTP_${res.status}`,
          message: data?.message || `${this.displayName} GET /orders/lookup returned HTTP ${res.status}`,
          raw: data || undefined,
        };
      }

      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return {
          ok: false,
          found: false,
          httpStatus: res.status,
          lookupMethod: 'GET_ORDERS_LOOKUP',
          status: 'error',
          delivered_items: [],
          error_code: 'MALFORMED_JSON',
          message: `${this.displayName} GET /orders/lookup returned malformed JSON response.`,
        };
      }

      const parsedLookup = this.parseLookupJsonPayload(data, res.status, 'GET_ORDERS_LOOKUP', params);
      if (parsedLookup.status === 'not_found' && params.supplierOrderRef?.trim()) {
        const fb = await this.fallbackOrderRecovery(ctx, params);
        if (fb) return fb;
      }
      return parsedLookup;
    } catch (err: any) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'GET_ORDERS_LOOKUP',
        status: 'error',
        delivered_items: [],
        error_code: 'NETWORK_ERROR',
        message: err?.message || `${this.displayName} GET /orders/lookup network error/timeout`,
      };
    }
  }

  public async diagnostics(ctx: DriverContext): Promise<DriverDiagnosticsResult> {
    const started = Date.now();
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        driverKey: this.driverKey,
        supplierId: ctx.supplierId,
        integrated: true,
        apiStatus: 'Offline',
        latencyMs: Date.now() - started,
        checks: [
          {
            name: 'Integration Readiness',
            ok: false,
            detail: readiness.reason || `${this.displayName} credentials not bound`,
          },
          {
            name: 'Driver Contract Methods',
            ok: true,
            detail: 'Health / Balance / Catalog / Quote / Purchase / Recovery / Diagnostics loaded',
          },
        ],
      };
    }

    const [bal, cat, recoveryProbe] = await Promise.all([
      this.balanceCheck(ctx),
      this.catalogSync(ctx),
      this.orderRecovery(ctx, { idempotencyKey: '__diag_nonexistent_probe__' }),
    ]);

    const firstProd = cat.products[0];
    let quoteCheck: { ok: boolean; detail: string };
    if (firstProd) {
      const q = await this.quote(ctx, { supplierProductId: firstProd.id, quantity: 1 });
      quoteCheck = {
        ok: q.ok,
        detail: q.ok
          ? `${firstProd.name.slice(0, 28)}: ${q.unitCostUsdt} ${q.currency} (${q.source})`
          : q.error || 'Quote unavailable',
      };
    } else {
      quoteCheck = {
        ok: cat.ok,
        detail: cat.ok ? 'No remote items to quote (0 catalog items)' : cat.error || 'Catalog required for quote',
      };
    }

    const extraChecks = await this.getExtraDiagnosticChecks(ctx, firstProd);
    const recoveryOk = recoveryProbe.ok;
    const extraOk = extraChecks.every(c => c.ok);
    const allCoreOk = bal.ok && cat.ok;
    const latencyMs = Date.now() - started;

    return {
      ok: allCoreOk && quoteCheck.ok && recoveryOk && extraOk,
      driverKey: this.driverKey,
      supplierId: ctx.supplierId,
      integrated: true,
      apiStatus: allCoreOk ? (recoveryOk && extraOk && latencyMs <= 4000 ? 'Healthy' : 'Warning') : 'Failed',
      latencyMs,
      checks: [
        {
          name: 'Integration Readiness',
          ok: true,
          detail: `Live ${this.displayName} driver bound (${ctx.baseUrl})`,
        },
        {
          name: 'Balance API',
          ok: bal.ok,
          detail: bal.ok ? `${bal.balanceUsdt} ${bal.currency}` : bal.error || 'Failed',
        },
        {
          name: 'Catalog Sync API',
          ok: cat.ok,
          detail: cat.ok ? `${cat.products.length} products readable` : cat.error || 'Failed',
        },
        {
          name: 'Quote Engine Check',
          ok: quoteCheck.ok,
          detail: quoteCheck.detail,
        },
        {
          name: this.getRecoveryCheckTitle(),
          ok: recoveryOk,
          detail: recoveryOk
            ? `Read-only lookup reachable (HTTP ${recoveryProbe.httpStatus}, status=${recoveryProbe.status})`
            : recoveryProbe.message || `HTTP ${recoveryProbe.httpStatus}`,
        },
        ...extraChecks,
      ],
    };
  }
}

/**
 * Live External Supplier Driver: VenteBot
 */
export class VenteBotDriver extends BaseExternalResellerDriver {
  public readonly driverKey = 'ventebot';
  public readonly displayName = 'VenteBot';
  protected readonly envPrefix = 'VENTEBOT';

  protected override async fallbackOrderRecovery(
    ctx: DriverContext,
    params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult | null> {
    const cleanRef = params.supplierOrderRef?.trim();
    if (!cleanRef) return null;

    for (const path of [
      `/order/${encodeURIComponent(cleanRef)}`,
      `/orders/${encodeURIComponent(cleanRef)}`,
    ]) {
      try {
        const res = await this.doFetch(
          ctx,
          path,
          { method: 'GET', headers: this.buildHeaders(ctx) },
          10000
        );
        if (res.status === 404 || res.status === 405 || res.status === 501) continue;
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || typeof data !== 'object') continue;
        return this.parseLookupJsonPayload(data, res.status, 'GET_ORDER_BY_REF', params);
      } catch {
        // try next fallback endpoint
      }
    }
    return null;
  }
}

/**
 * Live External Supplier Driver: NyStore
 * Official API Contract (https://nystoreofficial.shop):
 * - Auth Header: X-API-Key: <your key>
 * - GET  /api/v1/me          (Balance & Account Health)
 * - GET  /api/v1/products    (Catalog Sync & Catalog-Derived Quote)
 * - POST /api/v1/order       (Purchase)
 * - GET  /api/v1/orders      (Order Recovery List Lookup)
 * - GET  /api/v1/order/{id}  (Direct Order Recovery by ID)
 * - GET  /api/v1/stats       (Reseller Stats Diagnostic)
 * Also supports inbound webhooks (HMAC-SHA256 / secret verification) and proof file normalization.
 */
export class NyStoreDriver extends BaseExternalResellerDriver {
  public readonly driverKey = 'nystore';
  public readonly displayName = 'NyStore';
  protected readonly envPrefix = 'NYSTORE';

  /**
   * Normalize NyStore base URL so whether NYSTORE_BASE_URL is configured as
   * https://nystoreofficial.shop, https://nystoreofficial.shop/, or https://nystoreofficial.shop/api/v1,
   * all requests cleanly target {origin}/api/v1/... without duplicate prefixes.
   */
  public static resolveApiBaseUrl(rawBaseUrl: string): string {
    const clean = String(rawBaseUrl || '').trim().replace(/\/+$/, '');
    if (!clean) return '';
    if (/\/api\/v1$/i.test(clean)) {
      return clean;
    }
    const stripped = clean.replace(/\/api$/i, '').replace(/\/v1$/i, '');
    return `${stripped}/api/v1`;
  }

  private withApiV1Base(ctx: DriverContext): DriverContext {
    return {
      ...ctx,
      baseUrl: NyStoreDriver.resolveApiBaseUrl(ctx.baseUrl),
    };
  }

  protected override buildHeaders(ctx: DriverContext, extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(extra || {}),
    };
    if (ctx.apiKey) {
      headers['X-API-Key'] = ctx.apiKey;
    }
    return headers;
  }

  protected override normalizeRawProduct(p: any): SupplierRawProduct {
    const base = super.normalizeRawProduct(p);
    const cost =
      p?.your_cost ??
      p?.reseller_price ??
      p?.reseller_cost ??
      p?.wholesale_price ??
      p?.unit_price ??
      p?.cost_usdt ??
      p?.cost ??
      p?.price_usdt ??
      p?.price ??
      base.your_cost ??
      0;
    const rawStockCandidate =
      p?.stock ??
      p?.stock_quantity ??
      p?.stock_count ??
      p?.available_stock ??
      p?.available_quantity ??
      p?.qty ??
      p?.quantity;
    const hasExplicitNumericStock =
      rawStockCandidate !== undefined &&
      rawStockCandidate !== null &&
      String(rawStockCandidate).trim() !== '' &&
      Number.isFinite(Number(rawStockCandidate));
    const stock = hasExplicitNumericStock ? Number(rawStockCandidate) : base.stock ?? 0;
    const explicitAvailableFlag = p?.in_stock === true || p?.available === true;
    const isUnlimited =
      Boolean(p?.is_unlimited ?? p?.unlimited) ||
      stock > 1000 ||
      (!hasExplicitNumericStock && explicitAvailableFlag);

    return {
      ...base,
      your_cost: cost,
      price_usdt: p?.price_usdt ?? p?.price ?? cost,
      stock,
      stock_quantity: stock,
      is_unlimited: isUnlimited,
    };
  }

  protected override getRecoveryCheckTitle(): string {
    return 'Order Recovery (GET /api/v1/orders & /api/v1/order/{id})';
  }

  public override async balanceCheck(ctx: DriverContext): Promise<DriverBalanceResult> {
    const started = Date.now();
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        currency: 'USDT',
        latencyMs: Date.now() - started,
        error: readiness.reason,
        integrated: true,
      };
    }

    const apiCtx = this.withApiV1Base(ctx);
    try {
      const res = await this.doFetch(
        apiCtx,
        '/me',
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        8000
      );
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!res.ok) {
        return {
          ok: false,
          currency: 'USDT',
          latencyMs: Date.now() - started,
          error: data?.message || data?.error || `HTTP ${res.status}`,
          integrated: true,
        };
      }
      if (!data || typeof data !== 'object' || Array.isArray(data) || data.success === false) {
        return {
          ok: false,
          currency: 'USDT',
          latencyMs: Date.now() - started,
          error: data?.message || data?.error || 'MALFORMED_JSON',
          integrated: true,
        };
      }

      const unwrapped = unwrapEnvelope(data);
      const containers = [
        unwrapped,
        data,
        data.user,
        data.account,
        data.me,
        data.reseller,
        data.wallet,
        data.profile,
        data.data?.user,
        data.data?.account,
        data.data?.wallet,
        data.data?.reseller,
      ].filter((c): c is Record<string, any> => Boolean(c && typeof c === 'object' && !Array.isArray(c)));

      const balanceKeys = [
        'balance',
        'balance_usdt',
        'available_balance',
        'available',
        'wallet_balance',
        'credits',
        'credit',
        'funds',
      ];

      let rawBal: unknown = undefined;
      let currency = 'USDT';
      for (const c of containers) {
        if (typeof c.currency === 'string' && c.currency.trim()) {
          currency = c.currency.trim();
        }
        if (rawBal === undefined) {
          for (const key of balanceKeys) {
            if (c[key] !== undefined && c[key] !== null && String(c[key]).trim() !== '') {
              rawBal = c[key];
              break;
            }
          }
        }
      }

      const balance = parseSafeDecimal(rawBal ?? 0, 0);
      return {
        ok: true,
        balanceUsdt: balance.toFixed(4),
        currency,
        latencyMs: Date.now() - started,
        integrated: true,
      };
    } catch (err: any) {
      return {
        ok: false,
        currency: 'USDT',
        latencyMs: Date.now() - started,
        error: err?.message || 'NETWORK_ERROR',
        integrated: true,
      };
    }
  }

  public override async catalogSync(ctx: DriverContext): Promise<DriverCatalogResult> {
    return await super.catalogSync(this.withApiV1Base(ctx));
  }

  /**
   * NyStore official quote contract:
   * - POST /api/v1/quote with { service_id, quantity } -> { success: true, quote: { unit_price, total, currency } }
   * - Falls back to GET /api/v1/products (LIVE_CATALOG) for stock/price verification.
   */
  public override async quote(
    ctx: DriverContext,
    params: { supplierProductId: string | number; quantity: number }
  ): Promise<DriverQuoteResult> {
    const started = Date.now();
    const pid = String(params.supplierProductId);
    const qty = Math.max(1, Math.floor(params.quantity || 1));
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: readiness.reason,
        integrated: true,
      };
    }

    const apiCtx = this.withApiV1Base(ctx);
    try {
      const qRes = await this.doFetch(
        apiCtx,
        '/quote',
        {
          method: 'POST',
          headers: this.buildHeaders(apiCtx),
          body: JSON.stringify({ service_id: pid, product_id: pid, quantity: qty }),
        },
        8000
      );
      if (qRes.ok) {
        const rawText = await qRes.text();
        let data: any = null;
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = null;
        }
        if (data && typeof data === 'object' && data.success !== false) {
          const rec = (data.quote && typeof data.quote === 'object') ? data.quote : unwrapEnvelope(data);
          const unitRaw = rec.unit_price ?? rec.unit_cost ?? rec.your_cost ?? rec.price_usdt ?? rec.price;
          const totalRaw = rec.total ?? rec.total_cost ?? rec.total_price;
          const hasUnit = unitRaw !== undefined && unitRaw !== null && String(unitRaw).trim() !== '';
          const hasTotal = totalRaw !== undefined && totalRaw !== null && String(totalRaw).trim() !== '';
          if (hasUnit || hasTotal) {
            const unitDec = hasUnit
              ? parseSafeDecimal(unitRaw, 0)
              : parseSafeDecimal(totalRaw, 0).div(qty);
            const totalDec = hasTotal ? parseSafeDecimal(totalRaw, 0) : unitDec.times(qty);
            const stockNum = rec.available_stock ?? rec.stock ?? rec.stock_quantity;
            const parsedStock = stockNum !== undefined ? Number(stockNum) : undefined;
            const isUnlimited = Boolean(rec.is_unlimited || (parsedStock !== undefined && parsedStock > 1000));
            const inStock =
              rec.in_stock !== undefined
                ? Boolean(rec.in_stock)
                : rec.available !== undefined
                  ? Boolean(rec.available)
                  : isUnlimited || parsedStock === undefined || parsedStock >= qty;
            return {
              ok: true,
              supplierProductId: pid,
              quantity: qty,
              unitCostUsdt: unitDec.toFixed(4),
              totalCostUsdt: totalDec.toFixed(4),
              currency: String(rec.currency || 'USDT'),
              inStock,
              availableStock: parsedStock !== undefined && Number.isFinite(parsedStock) ? parsedStock : undefined,
              isUnlimited,
              latencyMs: Date.now() - started,
              source: 'LIVE_QUOTE_API',
              integrated: true,
            };
          }
        }
      }
    } catch {
      // Fallback cleanly to catalogSync if POST /api/v1/quote is not used or unreachable
    }

    const cat = await this.catalogSync(ctx);
    if (!cat.ok) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: cat.error,
        integrated: true,
      };
    }

    const found = cat.products.find(p => String(p.id) === pid);
    if (!found) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'LIVE_CATALOG',
        error: `Product not listed in ${this.displayName} catalog`,
        integrated: true,
      };
    }

    const unitCost = parseSafeDecimal(found.your_cost ?? found.price_usdt ?? 0, 0);
    const stock = Number(found.stock ?? found.stock_quantity ?? 0);
    const isUnlimited = Boolean(found.is_unlimited || stock > 1000);
    return {
      ok: true,
      supplierProductId: pid,
      quantity: qty,
      unitCostUsdt: unitCost.toFixed(4),
      totalCostUsdt: unitCost.times(qty).toFixed(4),
      currency: 'USDT',
      inStock: isUnlimited || stock >= qty,
      availableStock: Number.isFinite(stock) ? stock : 0,
      isUnlimited,
      latencyMs: Date.now() - started,
      source: 'LIVE_CATALOG',
      integrated: true,
    };
  }

  public override async purchase(ctx: DriverContext, payload: SupplierOrderPayload): Promise<SupplierOrderResponse> {
    const nystorePayload: SupplierOrderPayload & { service_id: string | number } = {
      ...payload,
      service_id: payload.product_id,
    };
    return await super.purchase(this.withApiV1Base(ctx), nystorePayload);
  }

  public override async orderRecovery(
    ctx: DriverContext,
    params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult> {
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'NONE',
        status: 'error',
        delivered_items: [],
        error_code: !ctx.apiKey ? 'INVALID_API_KEY' : 'NOT_INTEGRATED',
        message: readiness.reason,
      };
    }

    const cleanRef = params.supplierOrderRef?.trim() || '';
    const cleanKey = params.idempotencyKey?.trim() || '';
    if (!cleanRef && !cleanKey) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'NONE',
        status: 'error',
        delivered_items: [],
        error_code: 'EMPTY_LOOKUP_KEY',
        message: 'No order_ref or idempotency_key supplied for NyStore recovery lookup.',
      };
    }

    const apiCtx = this.withApiV1Base(ctx);

    // 1. Direct lookup via official GET /api/v1/order/{id} when supplier order ID/ref is known
    if (cleanRef) {
      try {
        const refRes = await this.doFetch(
          apiCtx,
          `/order/${encodeURIComponent(cleanRef)}`,
          { method: 'GET', headers: this.buildHeaders(apiCtx) },
          10000
        );
        const rawText = await refRes.text();
        let data: any = null;
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = null;
        }

        if (refRes.ok && data && typeof data === 'object' && !Array.isArray(data)) {
          const parsed = this.parseLookupJsonPayload(data, refRes.status, 'GET_ORDER_BY_REF', params);
          if (parsed.found || !cleanKey) {
            return parsed;
          }
        } else if (refRes.status !== 404) {
          return {
            ok: false,
            found: false,
            httpStatus: refRes.status,
            lookupMethod: 'GET_ORDER_BY_REF',
            status: 'error',
            delivered_items: [],
            error_code: data?.error_code || `HTTP_${refRes.status}`,
            message: data?.message || data?.error || `NyStore GET /api/v1/order/${cleanRef} returned HTTP ${refRes.status}`,
            raw: data || undefined,
          };
        }
      } catch (err: any) {
        if (!cleanKey) {
          return {
            ok: false,
            found: false,
            httpStatus: 0,
            lookupMethod: 'GET_ORDER_BY_REF',
            status: 'error',
            delivered_items: [],
            error_code: 'NETWORK_ERROR',
            message: err?.message || 'NyStore GET /api/v1/order/{id} network error/timeout',
          };
        }
      }
    }

    // 1b. Official receipt recovery via GET /api/v1/order/recover with Idempotency-Key header
    if (cleanKey && cleanKey !== '__diag_nonexistent_probe__') {
      try {
        const recRes = await this.doFetch(
          apiCtx,
          '/order/recover',
          { method: 'GET', headers: this.buildHeaders(apiCtx, { 'Idempotency-Key': cleanKey }) },
          10000
        );
        if (recRes.ok) {
          const recData = await recRes.json().catch(() => null);
          if (recData && typeof recData === 'object' && !Array.isArray(recData) && recData.success !== false) {
            const parsedRec = this.parseLookupJsonPayload(recData, recRes.status, 'GET_ORDERS_BY_KEY', params);
            if (parsedRec.found) {
              return parsedRec;
            }
          }
        }
      } catch {
        // Proceed to GET /api/v1/orders list scan
      }
    }

    // 2. List & match via official GET /api/v1/orders
    try {
      const listRes = await this.doFetch(
        apiCtx,
        '/orders',
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        10000
      );
      const rawText = await listRes.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!listRes.ok) {
        return {
          ok: false,
          found: false,
          httpStatus: listRes.status,
          lookupMethod: 'GET_ORDERS_BY_KEY',
          status: 'error',
          delivered_items: [],
          error_code: data?.error_code || `HTTP_${listRes.status}`,
          message: data?.message || data?.error || `NyStore GET /api/v1/orders returned HTTP ${listRes.status}`,
          raw: data || undefined,
        };
      }

      if (!data || typeof data !== 'object' || data.success === false) {
        return {
          ok: false,
          found: false,
          httpStatus: listRes.status,
          lookupMethod: 'GET_ORDERS_BY_KEY',
          status: 'error',
          delivered_items: [],
          error_code: 'MALFORMED_JSON',
          message: data?.message || 'NyStore GET /api/v1/orders returned malformed JSON response.',
        };
      }

      const ordersArr: any[] = Array.isArray(data)
        ? data
        : Array.isArray(data.orders)
          ? data.orders
          : Array.isArray(data.data)
            ? data.data
            : Array.isArray(data.data?.orders)
              ? data.data.orders
              : Array.isArray(data.data?.items)
                ? data.data.items
                : Array.isArray(data.result?.orders)
                  ? data.result.orders
                  : Array.isArray(data.items)
                    ? data.items
                    : [];

      const matched = ordersArr.find((ord: any) => {
        if (!ord || typeof ord !== 'object') return false;
        const candidatesRef = [ord.id, ord.order_id, ord.orderId, ord.order_ref, ord.ref, ord.reference]
          .filter(v => v !== undefined && v !== null)
          .map(v => String(v).trim());
        const candidatesKey = [ord.idempotency_key, ord.idempotencyKey, ord.client_order_id, ord.external_id, ord.reference]
          .filter(v => v !== undefined && v !== null)
          .map(v => String(v).trim());
        if (cleanRef && candidatesRef.includes(cleanRef)) return true;
        if (cleanKey && candidatesKey.includes(cleanKey)) return true;
        return false;
      });

      if (matched) {
        return this.parseLookupJsonPayload(matched, listRes.status, 'GET_ORDERS_BY_KEY', params);
      }

      return {
        ok: true,
        found: false,
        httpStatus: listRes.status,
        lookupMethod: 'GET_ORDERS_BY_KEY',
        status: 'not_found',
        delivered_items: [],
        error_code: 'ORDER_NOT_FOUND',
        message: 'Order not found in NyStore GET /api/v1/orders',
      };
    } catch (err: any) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'GET_ORDERS_BY_KEY',
        status: 'error',
        delivered_items: [],
        error_code: 'NETWORK_ERROR',
        message: err?.message || 'NyStore GET /api/v1/orders network error/timeout',
      };
    }
  }

  public static verifyWebhookSignature(params: {
    rawBody: string;
    signatureHeader?: string;
    secretHeader?: string;
    expectedSecret?: string;
  }): boolean {
    const secret = String(params.expectedSecret || '').trim();
    if (!secret) return false;

    const directHeader = String(params.secretHeader || '').trim();
    if (directHeader) {
      const a = Buffer.from(directHeader, 'utf8');
      const b = Buffer.from(secret, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return true;
      }
    }

    const sigRaw = String(params.signatureHeader || '').trim();
    if (!sigRaw) return false;

    // Support official NyStore-Signature format: "t=<unix_seconds>,v1=<hex>" (signs "${t}.${rawBody}")
    if (sigRaw.includes('t=') && sigRaw.includes('v1=')) {
      const parts: Record<string, string> = {};
      for (const segment of sigRaw.split(',')) {
        const idx = segment.indexOf('=');
        if (idx > 0) {
          parts[segment.slice(0, idx).trim()] = segment.slice(idx + 1).trim();
        }
      }
      if (parts.t && parts.v1) {
        const expectedV1 = crypto
          .createHmac('sha256', secret)
          .update(`${parts.t}.${params.rawBody}`, 'utf8')
          .digest('hex');
        const sigBuf = Buffer.from(parts.v1.toLowerCase(), 'utf8');
        const expBuf = Buffer.from(expectedV1.toLowerCase(), 'utf8');
        if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) {
          return true;
        }
      }
    }

    const sigHex = sigRaw.toLowerCase().startsWith('sha256=') ? sigRaw.slice(7).trim() : sigRaw;
    const expectedHex = crypto.createHmac('sha256', secret).update(params.rawBody, 'utf8').digest('hex');

    const sigBuf = Buffer.from(sigHex.toLowerCase(), 'utf8');
    const expBuf = Buffer.from(expectedHex.toLowerCase(), 'utf8');
    return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  }

  public static parseWebhookPayload(payload: any): {
    status: 'completed' | 'failed' | 'pending_invite' | 'pending' | 'uncertain';
    orderRef?: string;
    idempotencyKey?: string;
    deliveredItems: string[];
    proofFiles: string[];
    errorCode?: string;
    message?: string;
  } {
    const rec = unwrapEnvelope(payload || {});
    const eventStr = String(rec?.event ?? payload?.event ?? payload?.type ?? rec?.type ?? '').trim().toLowerCase();
    const rawStatusRaw =
      rec?.status ??
      rec?.order_status ??
      payload?.status ??
      payload?.order_status ??
      eventStr;
    const rawStatus = typeof rawStatusRaw === 'string'
      ? rawStatusRaw.replace(/^order\./, '').trim().toLowerCase()
      : '';

    const orderRef =
      rec?.order_id ??
      rec?.orderId ??
      rec?.order_ref ??
      payload?.data?.order_id ??
      payload?.order_id ??
      payload?.order_ref ??
      extractDriverOrderRef(rec, payload);
    const cleanOrderRef = orderRef !== undefined && orderRef !== null && String(orderRef).trim() ? String(orderRef).trim() : undefined;
    const idempotencyKey =
      rec?.idempotency_key || rec?.idempotencyKey || payload?.idempotency_key || payload?.idempotencyKey;
    const proofFiles = extractDriverProofFiles(payload);
    const rawItems = extractDriverDeliveredItems(payload);
    const deliveredItems = mergeProofFilesIntoDeliveredItems(rawItems, proofFiles);

    if (
      rawStatus === 'failed_no_charge' ||
      FAILED_STATUS_SET.has(rawStatus) ||
      payload?.success === false ||
      rec?.success === false
    ) {
      return {
        status: 'failed',
        orderRef: cleanOrderRef,
        idempotencyKey,
        deliveredItems: [],
        proofFiles,
        errorCode: rec?.error_code || payload?.error_code || (rawStatus === 'failed_no_charge' ? 'FAILED_NO_CHARGE' : 'WEBHOOK_FAILED'),
        message: rec?.message || payload?.message || 'NyStore webhook confirmed order failure',
      };
    }

    if (PENDING_INVITE_SET.has(rawStatus)) {
      return {
        status: 'pending_invite',
        orderRef: cleanOrderRef,
        idempotencyKey,
        deliveredItems,
        proofFiles,
        message: rec?.message || payload?.message,
      };
    }

    if (IN_PROGRESS_SET.has(rawStatus)) {
      return {
        status: 'pending',
        orderRef: cleanOrderRef,
        idempotencyKey,
        deliveredItems: [],
        proofFiles,
        message: rec?.message || payload?.message,
      };
    }

    if (DELIVERED_STATUS_SET.has(rawStatus) || deliveredItems.length > 0) {
      return {
        status: 'completed',
        orderRef: cleanOrderRef,
        idempotencyKey,
        deliveredItems,
        proofFiles,
        message: rec?.message || payload?.message || 'NyStore webhook confirmed order completion',
      };
    }

    return {
      status: 'uncertain',
      orderRef: cleanOrderRef,
      idempotencyKey,
      deliveredItems: [],
      proofFiles,
      errorCode: rec?.error_code || payload?.error_code || 'UNCERTAIN_WEBHOOK_STATUS',
      message: rec?.message || payload?.message || 'Unrecognized webhook event status',
    };
  }

  protected override enhancePurchaseResponse(res: SupplierOrderResponse, data: any): SupplierOrderResponse {
    const proofFiles = extractDriverProofFiles(data);
    if (proofFiles.length === 0) return res;
    const mergedItems = mergeProofFilesIntoDeliveredItems(res.delivered_items || [], proofFiles);
    if (!res.success && res.error_code === 'UNCERTAIN_MALFORMED_RESPONSE' && mergedItems.length > 0) {
      return {
        success: true,
        status: 'completed',
        order_ref: res.order_ref,
        delivered_items: mergedItems,
        proof_files: proofFiles,
        raw: data,
      };
    }
    return {
      ...res,
      delivered_items: mergedItems,
      proof_files: proofFiles,
    };
  }

  protected override enhanceLookupResult(res: SupplierOrderLookupResult, data: any): SupplierOrderLookupResult {
    const proofFiles = extractDriverProofFiles(data);
    if (proofFiles.length === 0) return res;
    const mergedItems = mergeProofFilesIntoDeliveredItems(res.delivered_items || [], proofFiles);
    return {
      ...res,
      delivered_items: mergedItems,
      proof_files: proofFiles,
    };
  }

  protected override async getExtraDiagnosticChecks(ctx: DriverContext) {
    const apiCtx = this.withApiV1Base(ctx);
    let statsCheck: { name: string; ok: boolean; detail: string };
    try {
      const res = await this.doFetch(
        apiCtx,
        '/stats',
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        8000
      );
      const data: any = await res.json().catch(() => null);
      if (res.ok && data && typeof data === 'object' && data.success !== false) {
        const rec = unwrapEnvelope(data);
        const totalOrders = rec.order_count ?? rec.total_orders ?? rec.orders_count ?? rec.orders;
        statsCheck = {
          name: 'Stats API (GET /api/v1/stats)',
          ok: true,
          detail:
            totalOrders !== undefined && totalOrders !== null
              ? `Reachable (HTTP ${res.status}, orders=${totalOrders})`
              : `Reachable (HTTP ${res.status})`,
        };
      } else {
        statsCheck = {
          name: 'Stats API (GET /api/v1/stats)',
          ok: false,
          detail: data?.message || data?.error || `HTTP ${res.status}`,
        };
      }
    } catch (err: any) {
      statsCheck = {
        name: 'Stats API (GET /api/v1/stats)',
        ok: false,
        detail: err?.message || 'NETWORK_ERROR',
      };
    }

    return [
      statsCheck,
      {
        name: 'Webhook Endpoint Support',
        ok: true,
        detail: ctx.webhookSecret
          ? 'POST /api/webhooks/nystore active (NYSTORE_WEBHOOK_SECRET configured)'
          : 'POST /api/webhooks/nystore route active (NYSTORE_WEBHOOK_SECRET unset)',
      },
      {
        name: 'Proof Files Normalization',
        ok: true,
        detail: 'Proof URLs & attachments normalized into AES-256-GCM encrypted delivery',
      },
    ];
  }
}

/**
 * Live External Supplier Driver: Cuppon'sHub
 * Official API Contract (https://cupponhub.shop/reseller/api/):
 * - Auth Header: X-API-Key: ch_live_xxx
 * - GET  ?action=balance
 * - GET  ?action=products
 * - POST ?action=purchase
 * - GET  ?action=order&order_id=...
 * Note: Responses use { ok: boolean, error?: string, ... }. Quote & Stock derive live from ?action=products.
 */
export class CupponsHubDriver extends BaseExternalResellerDriver {
  public readonly driverKey = 'cupponshub';
  public readonly displayName = "Cuppon'sHub";
  protected readonly envPrefix = 'CUPPONSHUB';

  /**
   * Normalize Cuppon'sHub base URL so whether CUPPONSHUB_BASE_URL is configured as
   * https://cupponhub.shop, https://cupponhub.shop/, https://cupponhub.shop/reseller/api,
   * or https://cupponhub.shop/reseller/api/, requests cleanly target .../reseller/api/?action=...
   */
  public static resolveApiBaseUrl(rawBaseUrl: string): string {
    const clean = String(rawBaseUrl || '').trim().replace(/\/+$/, '');
    if (!clean) return '';
    if (/\/reseller\/api$/i.test(clean)) {
      return `${clean}/`;
    }
    if (/\.php$/i.test(clean)) {
      return clean;
    }
    try {
      const u = new URL(clean);
      const pathname = u.pathname.replace(/\/+$/, '');
      if (!pathname || pathname === '/reseller') {
        return `${u.origin}/reseller/api/`;
      }
    } catch {
      // Preserve explicit custom strings
    }
    return `${clean}/`;
  }

  private withResolvedApiBase(ctx: DriverContext): DriverContext {
    return {
      ...ctx,
      baseUrl: CupponsHubDriver.resolveApiBaseUrl(ctx.baseUrl),
    };
  }

  protected override buildHeaders(ctx: DriverContext, extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(extra || {}),
    };
    if (ctx.apiKey) {
      headers['X-API-Key'] = ctx.apiKey;
    }
    return headers;
  }

  protected override async doFetch(
    ctx: DriverContext,
    path: string,
    init: RequestInit,
    timeoutMs = 10000
  ): Promise<Response> {
    const fetchImpl = ctx.fetchFn || fetch;
    const resolvedBase = CupponsHubDriver.resolveApiBaseUrl(ctx.baseUrl);
    let url: string;
    if (path.startsWith('http')) {
      url = path;
    } else if (path.startsWith('?')) {
      url = `${resolvedBase}${path}`;
    } else {
      const baseNoSlash = resolvedBase.replace(/\/+$/, '');
      url = `${baseNoSlash}${path.startsWith('/') ? path : `/${path}`}`;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, {
        ...init,
        signal: init.signal || controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private isEnvelopeFailure(data: any): boolean {
    return Boolean(data && typeof data === 'object' && (data.ok === false || data.success === false));
  }

  private extractErrorText(data: any, fallback: string): string {
    if (!data || typeof data !== 'object') return fallback;
    const candidate =
      data.error ??
      data.message ??
      data.data?.error ??
      data.data?.message ??
      data.result?.error ??
      data.result?.message;
    return candidate !== undefined && candidate !== null && String(candidate).trim()
      ? String(candidate).trim()
      : fallback;
  }

  private mapErrorCode(rawError: unknown, httpStatus: number): string {
    const clean = String(rawError || '').trim();
    const norm = clean.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (norm === 'INVALID_API_KEY' || norm === 'UNAUTHORIZED' || httpStatus === 401) return 'INVALID_API_KEY';
    if (norm === 'INSUFFICIENT_BALANCE' || norm === 'INSUFFICIENT_FUNDS' || httpStatus === 402) return 'INSUFFICIENT_BALANCE';
    if (norm === 'OUT_OF_STOCK' || norm === 'NO_STOCK') return 'OUT_OF_STOCK';
    if (norm === 'PRODUCT_NOT_FOUND' || norm === 'PRODUCT_UNAVAILABLE') return 'PRODUCT_UNAVAILABLE';
    if (norm) return norm;
    return `HTTP_${httpStatus || 500}`;
  }

  protected override normalizeRawProduct(p: any): SupplierRawProduct {
    const base = super.normalizeRawProduct(p);
    const id =
      p?.key ??
      p?.product_key ??
      p?.slug ??
      p?.id ??
      p?.service_id ??
      p?.serviceId ??
      p?.product_id ??
      p?.sku ??
      p?.code ??
      base.id ??
      '';
    const cost =
      p?.price_usdt_from ??
      p?.unit_usdt ??
      p?.your_cost ??
      p?.reseller_price ??
      p?.reseller_cost ??
      p?.wholesale_price ??
      p?.unit_price ??
      p?.cost_usdt ??
      p?.cost ??
      p?.price_usdt ??
      p?.price ??
      base.your_cost ??
      0;
    const rawStockCandidate =
      p?.stock ??
      p?.stock_quantity ??
      p?.stock_count ??
      p?.available_stock ??
      p?.available_quantity ??
      p?.qty ??
      p?.quantity;
    const hasExplicitNumericStock =
      rawStockCandidate !== undefined &&
      rawStockCandidate !== null &&
      String(rawStockCandidate).trim() !== '' &&
      Number.isFinite(Number(rawStockCandidate));
    const stock = hasExplicitNumericStock ? Number(rawStockCandidate) : base.stock ?? 0;
    const explicitAvailableFlag = p?.in_stock === true || p?.available === true;
    const isUnlimited =
      Boolean(p?.is_unlimited ?? p?.unlimited) ||
      stock > 1000 ||
      (!hasExplicitNumericStock && explicitAvailableFlag);

    return {
      ...base,
      id,
      your_cost: cost,
      price_usdt: p?.price_usdt_from ?? p?.price_usdt ?? p?.price ?? cost,
      stock,
      stock_quantity: stock,
      is_unlimited: isUnlimited,
    };
  }

  protected override getRecoveryCheckTitle(): string {
    return 'Order Recovery (GET ?action=order&order_id=...)';
  }

  public override async balanceCheck(ctx: DriverContext): Promise<DriverBalanceResult> {
    const started = Date.now();
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        currency: 'USDT',
        latencyMs: Date.now() - started,
        error: readiness.reason,
        integrated: true,
      };
    }

    const apiCtx = this.withResolvedApiBase(ctx);
    try {
      const res = await this.doFetch(
        apiCtx,
        '?action=balance',
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        8000
      );
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!res.ok) {
        return {
          ok: false,
          currency: 'USDT',
          latencyMs: Date.now() - started,
          error: this.extractErrorText(data, `HTTP ${res.status}`),
          integrated: true,
        };
      }
      if (!data || typeof data !== 'object' || Array.isArray(data) || this.isEnvelopeFailure(data)) {
        return {
          ok: false,
          currency: 'USDT',
          latencyMs: Date.now() - started,
          error: this.extractErrorText(data, 'MALFORMED_JSON'),
          integrated: true,
        };
      }

      const unwrapped = unwrapEnvelope(data);
      const containers = [
        unwrapped,
        data,
        data.wallet,
        data.account,
        data.reseller,
        data.data?.wallet,
        data.data?.account,
      ].filter((c): c is Record<string, any> => Boolean(c && typeof c === 'object' && !Array.isArray(c)));

      const balanceKeys = [
        'balance',
        'balance_usdt',
        'available_balance',
        'available',
        'wallet_balance',
        'credits',
        'credit',
        'funds',
      ];

      let rawBal: unknown = undefined;
      let currency = 'USDT';
      for (const c of containers) {
        if (typeof c.currency === 'string' && c.currency.trim()) {
          currency = c.currency.trim();
        }
        if (rawBal === undefined) {
          for (const key of balanceKeys) {
            if (c[key] !== undefined && c[key] !== null && String(c[key]).trim() !== '') {
              rawBal = c[key];
              break;
            }
          }
        }
      }

      const balance = parseSafeDecimal(rawBal ?? 0, 0);
      return {
        ok: true,
        balanceUsdt: balance.toFixed(4),
        currency,
        latencyMs: Date.now() - started,
        integrated: true,
      };
    } catch (err: any) {
      return {
        ok: false,
        currency: 'USDT',
        latencyMs: Date.now() - started,
        error: err?.message || 'NETWORK_ERROR',
        integrated: true,
      };
    }
  }

  public override async catalogSync(ctx: DriverContext): Promise<DriverCatalogResult> {
    const started = Date.now();
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        products: [],
        latencyMs: Date.now() - started,
        error: readiness.reason,
        integrated: true,
      };
    }

    const apiCtx = this.withResolvedApiBase(ctx);
    try {
      const res = await this.doFetch(
        apiCtx,
        '?action=products',
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        12000
      );
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!res.ok) {
        return {
          ok: false,
          products: [],
          latencyMs: Date.now() - started,
          error: this.extractErrorText(data, `HTTP ${res.status}`),
          integrated: true,
        };
      }
      if (!data || typeof data !== 'object' || (!Array.isArray(data) && this.isEnvelopeFailure(data))) {
        return {
          ok: false,
          products: [],
          latencyMs: Date.now() - started,
          error: this.extractErrorText(data, 'MALFORMED_JSON'),
          integrated: true,
        };
      }

      const extractProductList = (root: any): any[] => {
        if (Array.isArray(root)) return root;
        if (!root || typeof root !== 'object') return [];
        const candidates = [
          root.products,
          root.services,
          root.items,
          root.catalog,
          root.data,
          root.data?.products,
          root.data?.services,
          root.data?.items,
          root.result?.products,
          root.result?.items,
        ];
        for (const c of candidates) {
          if (Array.isArray(c)) return c;
          if (c && typeof c === 'object' && !Array.isArray(c)) {
            const entries = Object.entries(c).filter(([, v]) => v && typeof v === 'object');
            if (entries.length > 0) {
              return entries.map(([k, v]) => ({ key: k, ...(v as Record<string, any>) }));
            }
          }
        }
        return [];
      };

      const rawArr = extractProductList(data);
      const products = rawArr
        .map(p => this.normalizeRawProduct(p))
        .filter(p => String(p.id || '').trim().length > 0);

      if (products.length === 0) {
        driverLogger.warn("Cuppon'sHub GET ?action=products returned 0 readable products", {
          topLevelKeys: Array.isArray(data) ? ['<array>'] : Object.keys(data),
          rawArrayCount: rawArr.length,
          sampleKeys: rawArr[0] && typeof rawArr[0] === 'object' ? Object.keys(rawArr[0]) : [],
        });
      }

      return {
        ok: true,
        products,
        latencyMs: Date.now() - started,
        integrated: true,
      };
    } catch (err: any) {
      return {
        ok: false,
        products: [],
        latencyMs: Date.now() - started,
        error: err?.message || 'NETWORK_ERROR',
        integrated: true,
      };
    }
  }

  public override async quote(
    ctx: DriverContext,
    params: { supplierProductId: string | number; quantity: number }
  ): Promise<DriverQuoteResult> {
    const started = Date.now();
    const pid = String(params.supplierProductId);
    const qty = Math.max(1, Math.floor(params.quantity || 1));
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: readiness.reason,
        integrated: true,
      };
    }

    const cat = await this.catalogSync(ctx);
    if (!cat.ok) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: cat.error,
        integrated: true,
      };
    }

    const found = cat.products.find(p => String(p.id) === pid);
    if (!found) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'LIVE_CATALOG',
        error: `Product not listed in ${this.displayName} catalog`,
        integrated: true,
      };
    }

    const unitCost = parseSafeDecimal(found.your_cost ?? found.price_usdt ?? 0, 0);
    const stock = Number(found.stock ?? found.stock_quantity ?? 0);
    const isUnlimited = Boolean(found.is_unlimited || stock > 1000);
    return {
      ok: true,
      supplierProductId: pid,
      quantity: qty,
      unitCostUsdt: unitCost.toFixed(4),
      totalCostUsdt: unitCost.times(qty).toFixed(4),
      currency: 'USDT',
      inStock: isUnlimited || stock >= qty,
      availableStock: Number.isFinite(stock) ? stock : 0,
      isUnlimited,
      latencyMs: Date.now() - started,
      source: 'LIVE_CATALOG',
      integrated: true,
    };
  }

  public override async stockCheck(ctx: DriverContext, supplierProductId: string): Promise<DriverStockCheckResult> {
    const started = Date.now();
    const q = await this.quote(ctx, { supplierProductId, quantity: 1 });
    return {
      ok: q.ok,
      inStock: q.inStock,
      stock: q.availableStock ?? (q.inStock ? 1 : 0),
      isUnlimited: Boolean(q.isUnlimited),
      latencyMs: Date.now() - started,
      error: q.error,
      integrated: true,
    };
  }

  public override async purchase(ctx: DriverContext, payload: SupplierOrderPayload): Promise<SupplierOrderResponse> {
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        success: false,
        status: 'failed',
        error_code: !ctx.apiKey ? 'INVALID_API_KEY' : 'SUPPLIER_UNAVAILABLE',
        message: readiness.reason || `${this.displayName} credentials not configured`,
      };
    }

    const apiCtx = this.withResolvedApiBase(ctx);
    const purchaseBody: Record<string, unknown> = {
      product: String(payload.product_id),
      quantity: Math.max(1, Math.floor(payload.quantity || 1)),
    };
    if (payload.customer_email) {
      purchaseBody.customer_email = payload.customer_email;
    }

    try {
      const res = await this.doFetch(
        apiCtx,
        '?action=purchase',
        {
          method: 'POST',
          headers: this.buildHeaders(apiCtx, { 'Idempotency-Key': payload.idempotency_key }),
          body: JSON.stringify(purchaseBody),
        },
        15000
      );

      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return {
          success: false,
          status: 'failed',
          error_code: 'UNCERTAIN_MALFORMED_RESPONSE',
          message: `${this.displayName} returned non-JSON or malformed response (HTTP ${res.status}). Requires reconciliation before refunding.`,
        };
      }

      const record = unwrapEnvelope(data);
      const rawStatus = typeof record?.status === 'string'
        ? record.status.trim().toLowerCase()
        : typeof data.status === 'string'
          ? data.status.trim().toLowerCase()
          : '';
      const orderRef = extractDriverOrderRef(record, data);
      const deliveredItems = extractDriverDeliveredItems(data);

      if (res.status === 200 || res.status === 201) {
        if (rawStatus === 'uncertain') {
          return {
            success: false,
            status: 'failed',
            order_ref: orderRef,
            error_code: 'UNCERTAIN_SUPPLIER_STATUS',
            message: this.extractErrorText(record, `${this.displayName} returned uncertain order outcome; queued for lookup recovery.`),
            raw: data,
          };
        }

        const explicitFailure =
          data.ok === false ||
          data.success === false ||
          record?.ok === false ||
          record?.success === false ||
          FAILED_STATUS_SET.has(rawStatus) ||
          (rawStatus === 'error' && hasNonBenignErrorCode(record?.error_code ?? data.error_code ?? data.error)) ||
          hasNonBenignErrorCode(record?.error_code ?? data.error_code ?? data.error);

        if (explicitFailure) {
          const defaultErr = rawStatus === 'failed_no_charge' ? 'FAILED_NO_CHARGE' : 'SUPPLIER_REJECTED';
          const errRaw = record?.error_code ?? data.error_code ?? record?.error ?? data.error;
          return {
            success: false,
            status: 'failed',
            order_ref: orderRef,
            error_code: errRaw ? this.mapErrorCode(errRaw, res.status) : defaultErr,
            message: this.extractErrorText(record, this.extractErrorText(data, `${this.displayName} rejected order`)),
            raw: data,
          };
        }

        if (rawStatus === 'replayed') {
          return {
            success: true,
            status: 'replayed',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        if (DELIVERED_STATUS_SET.has(rawStatus)) {
          return {
            success: true,
            status: 'completed',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        if (PENDING_INVITE_SET.has(rawStatus)) {
          return {
            success: true,
            status: 'pending_invite',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        if (IN_PROGRESS_SET.has(rawStatus)) {
          return {
            success: true,
            status: 'pending',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        if (deliveredItems.length > 0 || orderRef) {
          return {
            success: true,
            status: deliveredItems.length > 0 ? 'completed' : 'pending_invite',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        return {
          success: false,
          status: 'failed',
          error_code: 'UNCERTAIN_MALFORMED_RESPONSE',
          message: `${this.displayName} returned 200 without recognized status, order reference, or delivery payload.`,
          raw: data,
        };
      }

      if (res.status === 408 || res.status === 429 || res.status >= 500) {
        const errCode = this.mapErrorCode(record?.error_code ?? data.error_code ?? data.error, res.status);
        const isDeterministic = [
          'OUT_OF_STOCK',
          'INSUFFICIENT_BALANCE',
          'INVALID_API_KEY',
          'PRODUCT_UNAVAILABLE',
          'INVALID_EMAIL',
          'FAILED_NO_CHARGE',
        ].includes(errCode);
        if (!isDeterministic) {
          return {
            success: false,
            status: 'failed',
            order_ref: orderRef,
            error_code: `UNCERTAIN_HTTP_${res.status}`,
            message: this.extractErrorText(
              data,
              `${this.displayName} returned ambiguous HTTP ${res.status}. Requires reconciliation before refunding.`
            ),
            raw: data,
          };
        }
      }

      const errorCode = this.mapErrorCode(record?.error_code ?? data.error_code ?? record?.error ?? data.error, res.status);
      return {
        success: false,
        status: 'failed',
        order_ref: orderRef,
        error_code: errorCode,
        message: this.extractErrorText(data, `${this.displayName} order rejected (HTTP ${res.status})`),
        raw: data,
      };
    } catch (err: any) {
      return {
        success: false,
        status: 'failed',
        error_code: 'UNCERTAIN_TIMEOUT',
        message:
          err?.message || `${this.displayName} purchase timed out or network error. Requires reconciliation before refunding.`,
      };
    }
  }

  public override async orderRecovery(
    ctx: DriverContext,
    params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult> {
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'NONE',
        status: 'error',
        delivered_items: [],
        error_code: !ctx.apiKey ? 'INVALID_API_KEY' : 'NOT_INTEGRATED',
        message: readiness.reason,
      };
    }

    const lookupId = params.supplierOrderRef?.trim() || params.idempotencyKey?.trim() || '';
    if (!lookupId) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'NONE',
        status: 'error',
        delivered_items: [],
        error_code: 'EMPTY_LOOKUP_KEY',
        message: `No order_ref or idempotency_key supplied for ${this.displayName} recovery lookup.`,
      };
    }

    const apiCtx = this.withResolvedApiBase(ctx);
    try {
      const res = await this.doFetch(
        apiCtx,
        `?action=order&order_id=${encodeURIComponent(lookupId)}`,
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        10000
      );

      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      const isNotFoundText = (obj: any): boolean => {
        if (!obj || typeof obj !== 'object') return false;
        const msg = String(obj.error || obj.message || obj.error_code || '').toLowerCase();
        return obj.found === false || obj.order?.found === false || /not.?found|unknown.?order|no.?order|does.?not.?exist/i.test(msg);
      };

      if (res.status === 404) {
        if (data && typeof data === 'object' && isNotFoundText(data)) {
          return {
            ok: true,
            found: false,
            httpStatus: 404,
            lookupMethod: 'GET_ORDER_BY_REF',
            status: 'not_found',
            delivered_items: [],
            error_code: 'ORDER_NOT_FOUND',
            message: this.extractErrorText(data, `Order not found at ${this.displayName}`),
            raw: data,
          };
        }
        return {
          ok: false,
          found: false,
          httpStatus: 404,
          lookupMethod: 'GET_ORDER_BY_REF',
          status: 'error',
          delivered_items: [],
          error_code: 'HTTP_404',
          message: this.extractErrorText(data, `${this.displayName} GET ?action=order returned HTTP 404`),
          raw: data || undefined,
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          found: false,
          httpStatus: res.status,
          lookupMethod: 'GET_ORDER_BY_REF',
          status: 'error',
          delivered_items: [],
          error_code: this.mapErrorCode(data?.error_code ?? data?.error, res.status),
          message: this.extractErrorText(data, `${this.displayName} GET ?action=order returned HTTP ${res.status}`),
          raw: data || undefined,
        };
      }

      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return {
          ok: false,
          found: false,
          httpStatus: res.status,
          lookupMethod: 'GET_ORDER_BY_REF',
          status: 'error',
          delivered_items: [],
          error_code: 'MALFORMED_JSON',
          message: `${this.displayName} GET ?action=order returned malformed JSON response.`,
        };
      }

      if (isNotFoundText(data)) {
        return {
          ok: true,
          found: false,
          httpStatus: res.status,
          lookupMethod: 'GET_ORDER_BY_REF',
          status: 'not_found',
          delivered_items: [],
          error_code: 'ORDER_NOT_FOUND',
          message: this.extractErrorText(data, `Order not found at ${this.displayName}`),
          raw: data,
        };
      }

      if (this.isEnvelopeFailure(data) && !data.order && !data.status) {
        return {
          ok: true,
          found: true,
          httpStatus: res.status,
          lookupMethod: 'GET_ORDER_BY_REF',
          status: 'failed',
          order_ref: params.supplierOrderRef || undefined,
          idempotency_key: params.idempotencyKey || undefined,
          delivered_items: [],
          error_code: this.mapErrorCode(data.error_code ?? data.error, res.status),
          message: this.extractErrorText(data, `${this.displayName} reported order failure`),
          raw: data,
        };
      }

      return this.parseLookupJsonPayload(data, res.status, 'GET_ORDER_BY_REF', params);
    } catch (err: any) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'GET_ORDER_BY_REF',
        status: 'error',
        delivered_items: [],
        error_code: 'NETWORK_ERROR',
        message: err?.message || `${this.displayName} GET ?action=order network error/timeout`,
      };
    }
  }

  public override async diagnostics(ctx: DriverContext): Promise<DriverDiagnosticsResult> {
    return await super.diagnostics(this.withResolvedApiBase(ctx));
  }

  protected override async getExtraDiagnosticChecks(
    ctx: DriverContext,
    firstProduct?: SupplierRawProduct
  ) {
    if (!firstProduct) {
      return [{ name: 'Catalog Stock Check (GET ?action=products)', ok: true, detail: 'No sample SKU in catalog to verify stock' }];
    }
    const inv = await this.stockCheck(ctx, String(firstProduct.id));
    return [
      {
        name: 'Catalog Stock Check (GET ?action=products)',
        ok: inv.ok,
        detail: inv.ok
          ? `${firstProduct.name.slice(0, 24)}: stock=${inv.isUnlimited ? 'unlimited' : inv.stock} (inStock=${inv.inStock})`
          : inv.error || 'Stock check failed',
      },
    ];
  }
}

/**
 * Live External Supplier Driver: ZFour
 * Supports: Balance, Products (Catalog Sync), Quote, Order (Purchase),
 * Order Tracking (Recovery across GET /orders/lookup, /orders/:ref/track, /order/:ref), Health & Diagnostics.
 */
export class ZFourDriver extends BaseExternalResellerDriver {
  public readonly driverKey = 'zfour';
  public readonly displayName = 'ZFour';
  protected readonly envPrefix = 'ZFOUR';

  protected override buildHeaders(ctx: DriverContext, extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(extra || {}),
    };
    if (ctx.apiKey) {
      headers['X-API-Key'] = ctx.apiKey.trim();
    }
    return headers;
  }

  protected override getRecoveryCheckTitle(): string {
    return 'Order Tracking (GET /orders/lookup & /track)';
  }

  protected override async fallbackOrderRecovery(
    ctx: DriverContext,
    params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult | null> {
    const cleanRef = params.supplierOrderRef?.trim();
    if (!cleanRef) return null;

    for (const path of [
      `/orders/${encodeURIComponent(cleanRef)}/track`,
      `/orders/${encodeURIComponent(cleanRef)}`,
      `/order/${encodeURIComponent(cleanRef)}`,
    ]) {
      try {
        const res = await this.doFetch(
          ctx,
          path,
          { method: 'GET', headers: this.buildHeaders(ctx) },
          10000
        );
        if (res.status === 404 || res.status === 405 || res.status === 501) continue;
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || typeof data !== 'object') continue;
        return this.parseLookupJsonPayload(data, res.status, 'GET_ORDER_BY_REF', params);
      } catch {
        // try next fallback endpoint
      }
    }
    return null;
  }
}

/**
 * Live External Supplier Driver: AIVault Hub
 * Official API Contract (https://reseller.aivaulthub.store/api/v1):
 * - Auth Header: X-API-Key: sk_live_xxxxx
 * - GET  /me             (Balance & Account Info)
 * - GET  /products       (Catalog Sync; items keyed by service_id, pricing_tiers, bulk_discounts)
 * - GET  /quote          (Live Quote via ?service_id=...&quantity=...)
 * - POST /order          (Purchase via { service_id, quantity, external_order_id })
 * - GET  /order/{id}     (Direct Order Recovery)
 * - GET  /orders         (Order List & External Order ID Recovery)
 * - GET  /stats          (Reseller Stats Diagnostic)
 * - GET  /orders/export  (Orders Export Diagnostic)
 */
export class AIVaultHubDriver extends BaseExternalResellerDriver {
  public readonly driverKey = 'aivaulthub';
  public readonly displayName = 'AIVault Hub';
  protected readonly envPrefix = 'AIVAULTHUB';

  public static resolveApiBaseUrl(rawBaseUrl: string): string {
    const clean = String(rawBaseUrl || '').trim().replace(/\/+$/, '');
    if (!clean) return '';
    if (/\/api\/v1$/i.test(clean)) {
      return clean;
    }
    const stripped = clean.replace(/\/api$/i, '').replace(/\/v1$/i, '');
    return `${stripped}/api/v1`;
  }

  private withApiV1Base(ctx: DriverContext): DriverContext {
    return {
      ...ctx,
      baseUrl: AIVaultHubDriver.resolveApiBaseUrl(ctx.baseUrl),
    };
  }

  protected override buildHeaders(ctx: DriverContext, extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(extra || {}),
    };
    if (ctx.apiKey) {
      headers['X-API-Key'] = ctx.apiKey.trim();
    }
    return headers;
  }

  private extractErrorDetail(data: any, fallback: string): string {
    if (!data || typeof data !== 'object') return fallback;
    const nestedErr = data.error && typeof data.error === 'object' ? data.error : null;
    const candidate =
      data.message ??
      nestedErr?.message ??
      (typeof data.error === 'string' ? data.error : undefined) ??
      data.data?.message ??
      data.data?.error ??
      data.detail;
    return candidate !== undefined && candidate !== null && String(candidate).trim()
      ? String(candidate).trim()
      : fallback;
  }

  private extractTierBaseCost(pricingTiers: unknown): number | string | undefined {
    if (Array.isArray(pricingTiers) && pricingTiers.length > 0) {
      const sorted = [...pricingTiers]
        .filter((t): t is Record<string, any> => Boolean(t && typeof t === 'object'))
        .sort((a, b) => {
          const qa = Number(a.min_qty ?? a.min_quantity ?? a.quantity ?? a.qty ?? a.from ?? 1);
          const qb = Number(b.min_qty ?? b.min_quantity ?? b.quantity ?? b.qty ?? b.from ?? 1);
          return (Number.isFinite(qa) ? qa : 1) - (Number.isFinite(qb) ? qb : 1);
        });
      for (const tier of sorted) {
        const val =
          tier.unit_price ??
          tier.price_usdt ??
          tier.price ??
          tier.cost ??
          tier.your_cost ??
          tier.amount ??
          tier.rate;
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          return val;
        }
      }
    } else if (pricingTiers && typeof pricingTiers === 'object' && !Array.isArray(pricingTiers)) {
      const obj = pricingTiers as Record<string, any>;
      for (const k of ['1', 'base', 'default', 'standard', 'unit_price', 'price', 'cost']) {
        const val = obj[k];
        if (val !== undefined && val !== null && (typeof val === 'number' || typeof val === 'string')) {
          return val;
        }
      }
      for (const val of Object.values(obj)) {
        if (typeof val === 'number' || (typeof val === 'string' && /^[+-]?\d/.test(val.trim()))) {
          return val;
        }
      }
    }
    return undefined;
  }

  private computeTieredUnitCost(product: SupplierRawProduct, qty: number): Decimal {
    let unitDec = parseSafeDecimal(product.your_cost ?? product.cost ?? product.price_usdt ?? 0, 0);

    if (Array.isArray(product.pricing_tiers) && product.pricing_tiers.length > 0) {
      const matchingTiers = product.pricing_tiers
        .filter((t: any) => t && typeof t === 'object')
        .map((t: any) => {
          const minQ = Number(t.min_qty ?? t.min_quantity ?? t.quantity ?? t.qty ?? t.from ?? 1);
          const maxQRaw = t.max_qty ?? t.max_quantity ?? t.to;
          const maxQ = maxQRaw !== undefined && maxQRaw !== null ? Number(maxQRaw) : Infinity;
          const tierVal =
            t.unit_price ?? t.price_usdt ?? t.price ?? t.cost ?? t.your_cost ?? t.amount ?? t.rate;
          return {
            minQ: Number.isFinite(minQ) ? minQ : 1,
            maxQ: Number.isFinite(maxQ) ? maxQ : Infinity,
            dec: tierVal !== undefined && tierVal !== null ? parseSafeDecimal(tierVal, -1) : new Decimal(-1),
          };
        })
        .filter(t => t.minQ <= qty && qty <= t.maxQ && t.dec.greaterThan(0))
        .sort((a, b) => b.minQ - a.minQ);

      if (matchingTiers.length > 0) {
        unitDec = matchingTiers[0].dec;
      }
    }

    if (Array.isArray(product.bulk_discounts) && product.bulk_discounts.length > 0 && unitDec.greaterThan(0)) {
      const matchingBulk = product.bulk_discounts
        .filter((b: any) => b && typeof b === 'object')
        .map((b: any) => {
          const minQ = Number(b.min_qty ?? b.min_quantity ?? b.quantity ?? b.qty ?? b.min_units ?? 1);
          return { minQ: Number.isFinite(minQ) ? minQ : 1, raw: b };
        })
        .filter(b => b.minQ <= qty)
        .sort((a, b) => b.minQ - a.minQ);

      if (matchingBulk.length > 0) {
        const rule = matchingBulk[0].raw;
        const explicitPrice = rule.unit_price ?? rule.discounted_price ?? rule.price;
        const discountPct = rule.discount_percent ?? rule.discount_pct ?? rule.percent ?? rule.discount;
        if (explicitPrice !== undefined && explicitPrice !== null && String(explicitPrice).trim() !== '') {
          const explicitDec = parseSafeDecimal(explicitPrice, -1);
          if (explicitDec.greaterThan(0)) unitDec = explicitDec;
        } else if (discountPct !== undefined && discountPct !== null && Number.isFinite(Number(discountPct))) {
          const pct = Math.max(0, Math.min(99, Number(discountPct)));
          unitDec = unitDec.times(new Decimal(100 - pct).div(100));
        }
      }
    }

    return unitDec;
  }

  protected override normalizeRawProduct(p: any): SupplierRawProduct {
    const base = super.normalizeRawProduct(p);
    // AIVault Hub products strictly use service_id
    const id = p?.service_id ?? p?.serviceId ?? p?.id ?? p?.product_id ?? p?.sku ?? p?.code ?? '';

    const directCost =
      p?.your_cost ??
      p?.reseller_price ??
      p?.reseller_cost ??
      p?.wholesale_price ??
      p?.unit_price ??
      p?.cost_usdt ??
      p?.cost ??
      p?.price_usdt ??
      p?.price;

    const hasDirectCost =
      directCost !== undefined &&
      directCost !== null &&
      String(directCost).trim() !== '' &&
      parseSafeDecimal(directCost, 0).greaterThan(0);

    const tierCost = this.extractTierBaseCost(p?.pricing_tiers);
    const resolvedCost = hasDirectCost ? directCost : tierCost ?? directCost ?? 0;

    const rawStockCandidate =
      p?.stock ??
      p?.stock_quantity ??
      p?.available_stock ??
      p?.available_quantity ??
      p?.qty ??
      p?.quantity;
    const hasExplicitNumericStock =
      rawStockCandidate !== undefined &&
      rawStockCandidate !== null &&
      String(rawStockCandidate).trim() !== '' &&
      Number.isFinite(Number(rawStockCandidate));
    const stock = hasExplicitNumericStock ? Number(rawStockCandidate) : base.stock ?? 0;
    const isUnlimited = Boolean(p?.is_unlimited ?? p?.unlimited ?? stock > 1000);
    const currency = String(p?.currency || 'USD').trim() || 'USD';

    return {
      ...base,
      id,
      service_id: id,
      your_cost: resolvedCost,
      cost: resolvedCost,
      price_usdt: p?.price_usdt ?? p?.price ?? resolvedCost,
      currency,
      pricing_tiers: p?.pricing_tiers,
      bulk_discounts: p?.bulk_discounts,
      stock,
      stock_quantity: stock,
      is_unlimited: isUnlimited,
    };
  }

  protected override getRecoveryCheckTitle(): string {
    return 'Order Recovery (GET /order/{id} & /orders)';
  }

  public override async balanceCheck(ctx: DriverContext): Promise<DriverBalanceResult> {
    const started = Date.now();
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        currency: 'USD',
        latencyMs: Date.now() - started,
        error: readiness.reason,
        integrated: true,
      };
    }

    const apiCtx = this.withApiV1Base(ctx);
    try {
      const res = await this.doFetch(
        apiCtx,
        '/me',
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        8000
      );
      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!res.ok) {
        return {
          ok: false,
          currency: 'USD',
          latencyMs: Date.now() - started,
          error: this.extractErrorDetail(data, `HTTP ${res.status}`),
          integrated: true,
        };
      }
      if (!data || typeof data !== 'object' || Array.isArray(data) || data.success === false) {
        return {
          ok: false,
          currency: 'USD',
          latencyMs: Date.now() - started,
          error: this.extractErrorDetail(data, 'MALFORMED_JSON'),
          integrated: true,
        };
      }

      const unwrapped = unwrapEnvelope(data);
      const rawBal =
        unwrapped.balance ??
        unwrapped.balance_usdt ??
        unwrapped.available_balance ??
        unwrapped.available ??
        unwrapped.wallet_balance ??
        data.balance ??
        data.balance_usdt ??
        0;
      const balance = parseSafeDecimal(rawBal, 0);
      const currency = String(unwrapped.currency || data.currency || 'USD').trim() || 'USD';

      return {
        ok: true,
        balanceUsdt: balance.toFixed(4),
        currency,
        latencyMs: Date.now() - started,
        integrated: true,
      };
    } catch (err: any) {
      return {
        ok: false,
        currency: 'USD',
        latencyMs: Date.now() - started,
        error: err?.message || 'NETWORK_ERROR',
        integrated: true,
      };
    }
  }

  public override async catalogSync(ctx: DriverContext): Promise<DriverCatalogResult> {
    return await super.catalogSync(this.withApiV1Base(ctx));
  }

  public override async quote(
    ctx: DriverContext,
    params: { supplierProductId: string | number; quantity: number }
  ): Promise<DriverQuoteResult> {
    const started = Date.now();
    const pid = String(params.supplierProductId);
    const qty = Math.max(1, Math.floor(params.quantity || 1));
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USD',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: readiness.reason,
        integrated: true,
      };
    }

    const apiCtx = this.withApiV1Base(ctx);
    try {
      const res = await this.doFetch(
        apiCtx,
        `/quote?service_id=${encodeURIComponent(pid)}&quantity=${qty}`,
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        8000
      );

      if (res.ok) {
        const rawText = await res.text();
        let data: any = null;
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = null;
        }
        if (data && typeof data === 'object' && data.success !== false) {
          const rec = (data.quote && typeof data.quote === 'object') ? data.quote : unwrapEnvelope(data);
          const unitRaw =
            rec.unit_price ??
            rec.unit_cost ??
            rec.price_per_unit ??
            rec.tier_price ??
            rec.your_cost ??
            rec.cost ??
            rec.price_usdt ??
            rec.price;
          const totalRaw =
            rec.total_price ??
            rec.total_cost ??
            rec.total_amount ??
            rec.total;
          const hasUnit = unitRaw !== undefined && unitRaw !== null && String(unitRaw).trim() !== '';
          const hasTotal = totalRaw !== undefined && totalRaw !== null && String(totalRaw).trim() !== '';
          if (hasUnit || hasTotal) {
            const unitDec = hasUnit
              ? parseSafeDecimal(unitRaw, 0)
              : parseSafeDecimal(totalRaw, 0).div(qty);
            const totalDec = hasTotal ? parseSafeDecimal(totalRaw, 0) : unitDec.times(qty);
            const stockNum = rec.available_stock ?? rec.stock ?? rec.stock_quantity;
            const parsedStock = stockNum !== undefined && stockNum !== null ? Number(stockNum) : undefined;
            const isUnlimited = Boolean(rec.is_unlimited || (parsedStock !== undefined && parsedStock > 1000));
            const inStock =
              rec.in_stock !== undefined
                ? Boolean(rec.in_stock)
                : rec.available !== undefined
                  ? Boolean(rec.available)
                  : isUnlimited || parsedStock === undefined || parsedStock >= qty;

            return {
              ok: true,
              supplierProductId: pid,
              quantity: qty,
              unitCostUsdt: unitDec.toFixed(4),
              totalCostUsdt: totalDec.toFixed(4),
              currency: String(rec.currency || data.currency || 'USD').trim() || 'USD',
              inStock,
              availableStock: parsedStock !== undefined && Number.isFinite(parsedStock) ? parsedStock : undefined,
              isUnlimited,
              latencyMs: Date.now() - started,
              source: 'LIVE_QUOTE_API',
              integrated: true,
            };
          }
        }
      } else if (res.status !== 404 && res.status !== 405 && res.status !== 501) {
        const errData = await res.json().catch(() => null);
        return {
          ok: false,
          supplierProductId: pid,
          quantity: qty,
          currency: 'USD',
          inStock: false,
          latencyMs: Date.now() - started,
          source: 'UNAVAILABLE',
          error: this.extractErrorDetail(errData, `HTTP ${res.status}`),
          integrated: true,
        };
      }
    } catch {
      // Fallback cleanly to GET /products catalogSync when /quote is unavailable
    }

    const cat = await this.catalogSync(ctx);
    if (!cat.ok) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USD',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: cat.error,
        integrated: true,
      };
    }

    const found = cat.products.find(p => String(p.service_id ?? p.id) === pid);
    if (!found) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USD',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'LIVE_CATALOG',
        error: `Service not listed in ${this.displayName} catalog`,
        integrated: true,
      };
    }

    const unitCost = this.computeTieredUnitCost(found, qty);
    const stock = Number(found.stock ?? found.stock_quantity ?? 0);
    const isUnlimited = Boolean(found.is_unlimited || stock > 1000);
    return {
      ok: true,
      supplierProductId: pid,
      quantity: qty,
      unitCostUsdt: unitCost.toFixed(4),
      totalCostUsdt: unitCost.times(qty).toFixed(4),
      currency: String(found.currency || 'USD'),
      inStock: isUnlimited || stock >= qty,
      availableStock: Number.isFinite(stock) ? stock : 0,
      isUnlimited,
      latencyMs: Date.now() - started,
      source: 'LIVE_CATALOG',
      integrated: true,
    };
  }

  public override async purchase(ctx: DriverContext, payload: SupplierOrderPayload): Promise<SupplierOrderResponse> {
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        success: false,
        status: 'failed',
        error_code: !ctx.apiKey ? 'INVALID_API_KEY' : 'SUPPLIER_UNAVAILABLE',
        message: readiness.reason || `${this.displayName} credentials not configured`,
      };
    }

    const apiCtx = this.withApiV1Base(ctx);
    const orderBody: Record<string, unknown> = {
      service_id: payload.product_id,
      quantity: payload.quantity,
      external_order_id: payload.idempotency_key,
    };
    if (payload.customer_email) {
      orderBody.customer_email = payload.customer_email;
    }

    try {
      const res = await this.doFetch(
        apiCtx,
        '/order',
        {
          method: 'POST',
          headers: this.buildHeaders(apiCtx, { 'Idempotency-Key': payload.idempotency_key }),
          body: JSON.stringify(orderBody),
        },
        15000
      );

      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return {
          success: false,
          status: 'failed',
          error_code: 'UNCERTAIN_MALFORMED_RESPONSE',
          message: `${this.displayName} returned non-JSON or malformed response (HTTP ${res.status}). Requires reconciliation before refunding.`,
        };
      }

      const record = unwrapEnvelope(data);
      const rawStatus = typeof record?.status === 'string'
        ? record.status.trim().toLowerCase()
        : typeof data.status === 'string'
          ? data.status.trim().toLowerCase()
          : '';
      const orderRef = extractDriverOrderRef(record, data);
      const deliveredItems = extractDriverDeliveredItems(data);

      if (res.status === 200 || res.status === 201) {
        if (rawStatus === 'uncertain') {
          return {
            success: false,
            status: 'failed',
            order_ref: orderRef,
            error_code: 'UNCERTAIN_SUPPLIER_STATUS',
            message: this.extractErrorDetail(data, `${this.displayName} returned uncertain order outcome; queued for lookup recovery.`),
            raw: data,
          };
        }

        const explicitFailure =
          data.success === false ||
          record?.success === false ||
          FAILED_STATUS_SET.has(rawStatus) ||
          (rawStatus === 'error' && hasNonBenignErrorCode(record?.error_code ?? data.error_code)) ||
          hasNonBenignErrorCode(record?.error_code ?? data.error_code);

        if (explicitFailure) {
          const defaultErr = rawStatus === 'failed_no_charge' ? 'FAILED_NO_CHARGE' : 'SUPPLIER_REJECTED';
          return {
            success: false,
            status: 'failed',
            order_ref: orderRef,
            error_code: record?.error_code || data.error_code || defaultErr,
            message: this.extractErrorDetail(data, `${this.displayName} rejected order`),
            raw: data,
          };
        }

        if (rawStatus === 'replayed') {
          return {
            success: true,
            status: 'replayed',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        if (DELIVERED_STATUS_SET.has(rawStatus)) {
          return {
            success: true,
            status: 'completed',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        if (PENDING_INVITE_SET.has(rawStatus)) {
          return {
            success: true,
            status: 'pending_invite',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        if (IN_PROGRESS_SET.has(rawStatus)) {
          return {
            success: true,
            status: 'pending',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        if (deliveredItems.length > 0 || orderRef) {
          return {
            success: true,
            status: deliveredItems.length > 0 ? 'completed' : 'pending_invite',
            order_ref: orderRef,
            delivered_items: deliveredItems,
            raw: data,
          };
        }

        return {
          success: false,
          status: 'failed',
          error_code: 'UNCERTAIN_MALFORMED_RESPONSE',
          message: `${this.displayName} returned 200 without recognized status, order reference, or delivery payload.`,
          raw: data,
        };
      }

      const rawErrString =
        record?.error_code ||
        data.error_code ||
        (typeof data.error === 'string' ? data.error : typeof data.error?.code === 'string' ? data.error.code : '');
      const normalizedErrCode = rawErrString
        ? String(rawErrString).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_')
        : '';

      if (res.status === 408 || res.status === 429 || res.status >= 500) {
        const isDeterministic = [
          'OUT_OF_STOCK',
          'INSUFFICIENT_BALANCE',
          'INVALID_API_KEY',
          'MISSING_API_KEY',
          'PRODUCT_UNAVAILABLE',
          'SERVICE_UNAVAILABLE',
          'INVALID_EMAIL',
          'FAILED_NO_CHARGE',
        ].includes(normalizedErrCode);
        if (!isDeterministic) {
          return {
            success: false,
            status: 'failed',
            order_ref: orderRef,
            error_code: `UNCERTAIN_HTTP_${res.status}`,
            message: this.extractErrorDetail(
              data,
              `${this.displayName} returned ambiguous HTTP ${res.status}. Requires reconciliation before refunding.`
            ),
            raw: data,
          };
        }
      }

      const mappedErrorCode =
        normalizedErrCode === 'MISSING_API_KEY' || res.status === 401
          ? 'INVALID_API_KEY'
          : normalizedErrCode === 'INSUFFICIENT_FUNDS' || res.status === 402
            ? 'INSUFFICIENT_BALANCE'
            : normalizedErrCode === 'SERVICE_NOT_FOUND' || normalizedErrCode === 'PRODUCT_NOT_FOUND'
              ? 'PRODUCT_UNAVAILABLE'
              : normalizedErrCode || 'API_ERROR';

      return {
        success: false,
        status: 'failed',
        order_ref: orderRef,
        error_code: mappedErrorCode,
        message: this.extractErrorDetail(data, `${this.displayName} order rejected`),
        raw: data,
      };
    } catch (err: any) {
      return {
        success: false,
        status: 'failed',
        error_code: 'UNCERTAIN_TIMEOUT',
        message:
          err?.message || `${this.displayName} purchase timed out or network error. Requires reconciliation before refunding.`,
      };
    }
  }

  public override async orderRecovery(
    ctx: DriverContext,
    params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult> {
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'NONE',
        status: 'error',
        delivered_items: [],
        error_code: !ctx.apiKey ? 'INVALID_API_KEY' : 'NOT_INTEGRATED',
        message: readiness.reason,
      };
    }

    const cleanRef = params.supplierOrderRef?.trim() || '';
    const cleanKey = params.idempotencyKey?.trim() || '';
    if (!cleanRef && !cleanKey) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'NONE',
        status: 'error',
        delivered_items: [],
        error_code: 'EMPTY_LOOKUP_KEY',
        message: `No order_ref or external_order_id supplied for ${this.displayName} recovery lookup.`,
      };
    }

    const apiCtx = this.withApiV1Base(ctx);

    // 1. Direct lookup via official GET /order/{id}
    if (cleanRef) {
      try {
        const refRes = await this.doFetch(
          apiCtx,
          `/order/${encodeURIComponent(cleanRef)}`,
          { method: 'GET', headers: this.buildHeaders(apiCtx) },
          10000
        );
        const rawText = await refRes.text();
        let data: any = null;
        try {
          data = rawText ? JSON.parse(rawText) : null;
        } catch {
          data = null;
        }

        if (refRes.ok && data && typeof data === 'object' && !Array.isArray(data)) {
          const parsed = this.parseLookupJsonPayload(data, refRes.status, 'GET_ORDER_BY_REF', params);
          if (parsed.found || !cleanKey) {
            return parsed;
          }
        } else if (refRes.status !== 404) {
          return {
            ok: false,
            found: false,
            httpStatus: refRes.status,
            lookupMethod: 'GET_ORDER_BY_REF',
            status: 'error',
            delivered_items: [],
            error_code: data?.error_code || `HTTP_${refRes.status}`,
            message: this.extractErrorDetail(data, `${this.displayName} GET /order/${cleanRef} returned HTTP ${refRes.status}`),
            raw: data || undefined,
          };
        }
      } catch (err: any) {
        if (!cleanKey) {
          return {
            ok: false,
            found: false,
            httpStatus: 0,
            lookupMethod: 'GET_ORDER_BY_REF',
            status: 'error',
            delivered_items: [],
            error_code: 'NETWORK_ERROR',
            message: err?.message || `${this.displayName} GET /order/${cleanRef} network error/timeout`,
          };
        }
      }
    }

    // 2. List & match via official GET /orders (matches order_id / id / external_order_id / idempotency_key)
    try {
      const listRes = await this.doFetch(
        apiCtx,
        '/orders',
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        10000
      );
      const rawText = await listRes.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      if (!listRes.ok) {
        return {
          ok: false,
          found: false,
          httpStatus: listRes.status,
          lookupMethod: 'GET_ORDERS_BY_KEY',
          status: 'error',
          delivered_items: [],
          error_code: data?.error_code || `HTTP_${listRes.status}`,
          message: this.extractErrorDetail(data, `${this.displayName} GET /orders returned HTTP ${listRes.status}`),
          raw: data || undefined,
        };
      }

      if (!data || typeof data !== 'object' || data.success === false) {
        return {
          ok: false,
          found: false,
          httpStatus: listRes.status,
          lookupMethod: 'GET_ORDERS_BY_KEY',
          status: 'error',
          delivered_items: [],
          error_code: 'MALFORMED_JSON',
          message: this.extractErrorDetail(data, `${this.displayName} GET /orders returned malformed JSON response.`),
        };
      }

      const ordersArr: any[] = Array.isArray(data)
        ? data
        : Array.isArray(data.orders)
          ? data.orders
          : Array.isArray(data.data)
            ? data.data
            : Array.isArray(data.data?.orders)
              ? data.data.orders
              : Array.isArray(data.data?.items)
                ? data.data.items
                : Array.isArray(data.result?.orders)
                  ? data.result.orders
                  : Array.isArray(data.items)
                    ? data.items
                    : [];

      const matched = ordersArr.find((ord: any) => {
        if (!ord || typeof ord !== 'object') return false;
        const candidatesRef = [ord.id, ord.order_id, ord.orderId, ord.order_ref, ord.ref, ord.reference]
          .filter(v => v !== undefined && v !== null)
          .map(v => String(v).trim());
        const candidatesKey = [
          ord.external_order_id,
          ord.externalOrderId,
          ord.idempotency_key,
          ord.idempotencyKey,
          ord.client_order_id,
          ord.external_id,
          ord.reference,
        ]
          .filter(v => v !== undefined && v !== null)
          .map(v => String(v).trim());
        if (cleanRef && candidatesRef.includes(cleanRef)) return true;
        if (cleanKey && candidatesKey.includes(cleanKey)) return true;
        return false;
      });

      if (matched) {
        const parsedMatched = this.parseLookupJsonPayload(matched, listRes.status, 'GET_ORDERS_BY_KEY', params);
        const matchedRef = parsedMatched.order_ref;
        if (matchedRef && matchedRef !== cleanRef && parsedMatched.delivered_items.length === 0) {
          try {
            const deepRes = await this.doFetch(
              apiCtx,
              `/order/${encodeURIComponent(matchedRef)}`,
              { method: 'GET', headers: this.buildHeaders(apiCtx) },
              8000
            );
            const deepData = await deepRes.json().catch(() => null);
            if (deepRes.ok && deepData && typeof deepData === 'object' && !Array.isArray(deepData)) {
              const deepParsed = this.parseLookupJsonPayload(deepData, deepRes.status, 'GET_ORDER_BY_REF', params);
              if (deepParsed.found) return deepParsed;
            }
          } catch {
            // Keep list match payload if deep fetch fails
          }
        }
        return parsedMatched;
      }

      return {
        ok: true,
        found: false,
        httpStatus: listRes.status,
        lookupMethod: 'GET_ORDERS_BY_KEY',
        status: 'not_found',
        delivered_items: [],
        error_code: 'ORDER_NOT_FOUND',
        message: `Order not found in ${this.displayName} GET /orders`,
      };
    } catch (err: any) {
      return {
        ok: false,
        found: false,
        httpStatus: 0,
        lookupMethod: 'GET_ORDERS_BY_KEY',
        status: 'error',
        delivered_items: [],
        error_code: 'NETWORK_ERROR',
        message: err?.message || `${this.displayName} GET /orders network error/timeout`,
      };
    }
  }

  public async getStats(ctx: DriverContext): Promise<{
    ok: boolean;
    httpStatus: number;
    stats?: Record<string, any>;
    error?: string;
  }> {
    const apiCtx = this.withApiV1Base(ctx);
    try {
      const res = await this.doFetch(
        apiCtx,
        '/stats',
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        8000
      );
      const data: any = await res.json().catch(() => null);
      if (!res.ok) {
        return {
          ok: false,
          httpStatus: res.status,
          error: this.extractErrorDetail(data, `HTTP ${res.status}`),
        };
      }
      if (!data || typeof data !== 'object' || data.success === false) {
        return {
          ok: false,
          httpStatus: res.status,
          error: this.extractErrorDetail(data, 'MALFORMED_JSON'),
        };
      }
      return {
        ok: true,
        httpStatus: res.status,
        stats: unwrapEnvelope(data),
      };
    } catch (err: any) {
      return {
        ok: false,
        httpStatus: 0,
        error: err?.message || 'NETWORK_ERROR',
      };
    }
  }

  public async exportOrders(ctx: DriverContext): Promise<{
    ok: boolean;
    httpStatus: number;
    count?: number;
    error?: string;
  }> {
    const apiCtx = this.withApiV1Base(ctx);
    try {
      const res = await this.doFetch(
        apiCtx,
        '/orders/export',
        { method: 'GET', headers: this.buildHeaders(apiCtx) },
        10000
      );
      const rawText = await res.text();
      if (!res.ok) {
        let errJson: any = null;
        try {
          errJson = rawText ? JSON.parse(rawText) : null;
        } catch {
          errJson = null;
        }
        return {
          ok: false,
          httpStatus: res.status,
          error: this.extractErrorDetail(errJson, `HTTP ${res.status}`),
        };
      }
      let count: number | undefined;
      try {
        const parsed = rawText ? JSON.parse(rawText) : null;
        if (Array.isArray(parsed)) count = parsed.length;
        else if (Array.isArray(parsed?.orders)) count = parsed.orders.length;
        else if (Array.isArray(parsed?.data)) count = parsed.data.length;
      } catch {
        // CSV or plain export payload
        const lines = rawText.split(/\r?\n/).filter(l => l.trim().length > 0);
        count = lines.length > 0 ? Math.max(0, lines.length - 1) : 0;
      }
      return {
        ok: true,
        httpStatus: res.status,
        count,
      };
    } catch (err: any) {
      return {
        ok: false,
        httpStatus: 0,
        error: err?.message || 'NETWORK_ERROR',
      };
    }
  }

  public override async diagnostics(ctx: DriverContext): Promise<DriverDiagnosticsResult> {
    const started = Date.now();
    const readiness = this.hasCredentialsAndEndpoint(ctx);
    if (!readiness.ready) {
      const msg = readiness.reason || `${this.displayName} credentials not bound`;
      return {
        ok: false,
        driverKey: this.driverKey,
        supplierId: ctx.supplierId,
        integrated: true,
        apiStatus: 'Offline',
        latencyMs: Date.now() - started,
        checks: [
          { name: 'Authentication', ok: false, status: 'FAIL', detail: msg },
          { name: 'Balance', ok: false, status: 'FAIL', detail: msg },
          { name: 'Products', ok: false, status: 'FAIL', detail: msg },
          { name: 'Quotes', ok: false, status: 'FAIL', detail: msg },
          { name: 'Orders', ok: false, status: 'FAIL', detail: msg },
          { name: 'Recovery', ok: false, status: 'FAIL', detail: msg },
          { name: 'Stats', ok: false, status: 'FAIL', detail: msg },
          { name: 'Sync', ok: false, status: 'FAIL', detail: msg },
        ],
      };
    }

    const apiCtx = this.withApiV1Base(ctx);
    const [bal, cat, ordersExportRes, recoveryProbe, statsRes] = await Promise.all([
      this.balanceCheck(ctx),
      this.catalogSync(ctx),
      this.exportOrders(ctx),
      this.orderRecovery(ctx, {
        supplierOrderRef: '__diag_nonexistent_probe__',
        idempotencyKey: '__diag_nonexistent_probe__',
      }),
      this.getStats(ctx),
    ]);

    const authOk =
      bal.ok ||
      (!String(bal.error || '').toLowerCase().includes('401') &&
        !String(bal.error || '').toLowerCase().includes('api_key') &&
        !String(bal.error || '').toLowerCase().includes('unauthorized') &&
        (cat.ok || recoveryProbe.ok));

    const firstProd = cat.products[0];
    let quoteCheck: { ok: boolean; status: 'PASS' | 'WARNING' | 'FAIL'; detail: string };
    if (firstProd) {
      const q = await this.quote(ctx, { supplierProductId: firstProd.id, quantity: 1 });
      quoteCheck = q.ok
        ? {
            ok: true,
            status: q.source === 'LIVE_QUOTE_API' ? 'PASS' : 'WARNING',
            detail: `${firstProd.name.slice(0, 28)} (${firstProd.id}): ${q.unitCostUsdt} ${q.currency} (${q.source})`,
          }
        : {
            ok: false,
            status: 'FAIL',
            detail: q.error || 'Quote unavailable',
          };
    } else {
      quoteCheck = {
        ok: cat.ok,
        status: cat.ok ? 'WARNING' : 'FAIL',
        detail: cat.ok ? 'No remote services available to quote (0 catalog items)' : cat.error || 'Catalog required for quote',
      };
    }

    const productsStatus: 'PASS' | 'WARNING' | 'FAIL' = !cat.ok
      ? 'FAIL'
      : cat.products.length > 0
        ? 'PASS'
        : 'WARNING';

    const ordersListOk = recoveryProbe.ok || (recoveryProbe.httpStatus >= 200 && recoveryProbe.httpStatus < 300);
    const ordersStatus: 'PASS' | 'WARNING' | 'FAIL' = !ordersListOk
      ? 'FAIL'
      : ordersExportRes.ok || ordersExportRes.httpStatus === 404 || ordersExportRes.httpStatus === 405
        ? 'PASS'
        : 'WARNING';

    const statsStatus: 'PASS' | 'WARNING' | 'FAIL' = statsRes.ok
      ? 'PASS'
      : statsRes.httpStatus === 404 || statsRes.httpStatus === 405
        ? 'WARNING'
        : 'FAIL';

    const hasServiceIds = cat.products.every(p => String(p.service_id ?? p.id).trim().length > 0);
    const syncStatus: 'PASS' | 'WARNING' | 'FAIL' = !cat.ok || !hasServiceIds
      ? 'FAIL'
      : cat.products.length > 0
        ? 'PASS'
        : 'WARNING';

    const totalOrders =
      statsRes.stats?.order_count ??
      statsRes.stats?.total_orders ??
      statsRes.stats?.orders_count ??
      statsRes.stats?.orders;

    const checks: DriverDiagnosticsResult['checks'] = [
      {
        name: 'Authentication',
        ok: authOk,
        status: authOk ? 'PASS' : 'FAIL',
        detail: authOk
          ? `X-API-Key accepted (${apiCtx.baseUrl})`
          : bal.error || 'Authentication rejected (X-API-Key)',
      },
      {
        name: 'Balance',
        ok: bal.ok,
        status: bal.ok ? 'PASS' : 'FAIL',
        detail: bal.ok ? `${bal.balanceUsdt} ${bal.currency}` : bal.error || 'Failed',
      },
      {
        name: 'Products',
        ok: cat.ok,
        status: productsStatus,
        detail: cat.ok ? `${cat.products.length} services parsed via service_id` : cat.error || 'Failed',
      },
      {
        name: 'Quotes',
        ok: quoteCheck.ok,
        status: quoteCheck.status,
        detail: quoteCheck.detail,
      },
      {
        name: 'Orders',
        ok: ordersListOk,
        status: ordersStatus,
        detail: ordersListOk
          ? `GET /orders reachable (HTTP ${recoveryProbe.httpStatus})${ordersExportRes.ok ? `, /orders/export HTTP ${ordersExportRes.httpStatus}` : ''}`
          : recoveryProbe.message || `HTTP ${recoveryProbe.httpStatus}`,
      },
      {
        name: 'Recovery',
        ok: recoveryProbe.ok,
        status: recoveryProbe.ok ? 'PASS' : 'FAIL',
        detail: recoveryProbe.ok
          ? `GET /order/{id} & /orders reachable (HTTP ${recoveryProbe.httpStatus}, status=${recoveryProbe.status})`
          : recoveryProbe.message || `HTTP ${recoveryProbe.httpStatus}`,
      },
      {
        name: 'Stats',
        ok: statsStatus !== 'FAIL',
        status: statsStatus,
        detail: statsRes.ok
          ? totalOrders !== undefined && totalOrders !== null
            ? `GET /stats reachable (HTTP ${statsRes.httpStatus}, orders=${totalOrders})`
            : `GET /stats reachable (HTTP ${statsRes.httpStatus})`
          : statsRes.error || `HTTP ${statsRes.httpStatus}`,
      },
      {
        name: 'Sync',
        ok: syncStatus !== 'FAIL',
        status: syncStatus,
        detail: cat.ok
          ? `${cat.products.length} services ready for Supplier Mirror (service_id, pricing_tiers, bulk_discounts)`
          : cat.error || 'Catalog sync unreadable',
      },
    ];

    const hasFail = checks.some(c => c.status === 'FAIL');
    const hasWarning = checks.some(c => c.status === 'WARNING');
    const latencyMs = Date.now() - started;
    const apiStatus: DriverDiagnosticsResult['apiStatus'] = hasFail
      ? 'Failed'
      : hasWarning || latencyMs > 4000
        ? 'Warning'
        : 'Healthy';

    return {
      ok: !hasFail,
      driverKey: this.driverKey,
      supplierId: ctx.supplierId,
      integrated: true,
      apiStatus,
      latencyMs,
      checks,
    };
  }
}

/**
 * Standard Reseller HTTP Scaffold Driver for Upcoming Ecosystem Candidates
 * (NyStore, Cuppon'sHub, ZFour, or future APIs).
 * Safely reports scaffold status unless a live endpoint + fetchOverride/credentials are bound.
 */
export class ScaffoldSupplierDriver implements ISupplierDriver {
  public readonly isLiveImplemented = false;

  constructor(
    public readonly driverKey: string,
    public readonly displayName: string
  ) {}

  private isPlaceholderEndpoint(baseUrl: string): boolean {
    return !baseUrl || baseUrl.includes('.example') || baseUrl.includes('.invalid');
  }

  public async healthCheck(ctx: DriverContext): Promise<DriverHealthResult> {
    if (this.isPlaceholderEndpoint(ctx.baseUrl) && !ctx.fetchFn) {
      return {
        ok: false,
        apiStatus: 'Offline',
        latencyMs: 0,
        message: `${this.displayName} driver scaffold ready (API credentials not bound yet).`,
        integrated: false,
      };
    }

    const bal = await this.balanceCheck(ctx);
    return {
      ok: bal.ok,
      apiStatus: bal.ok ? 'Healthy' : 'Warning',
      latencyMs: bal.latencyMs,
      message: bal.ok ? `Connected (${bal.balanceUsdt} ${bal.currency})` : bal.error || 'Unreachable',
      integrated: bal.integrated,
    };
  }

  public async balanceCheck(ctx: DriverContext): Promise<DriverBalanceResult> {
    const started = Date.now();
    if (this.isPlaceholderEndpoint(ctx.baseUrl) && !ctx.fetchFn) {
      return {
        ok: false,
        currency: 'USDT',
        latencyMs: 0,
        error: `${this.displayName} API not integrated yet (scaffold mode).`,
        integrated: false,
      };
    }

    try {
      const fetchImpl = ctx.fetchFn || fetch;
      const res = await fetchImpl(`${ctx.baseUrl.replace(/\/+$/, '')}/balance`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(ctx.apiKey ? { Authorization: `Bearer ${ctx.apiKey}` } : {}),
        },
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok || !json) {
        return {
          ok: false,
          currency: 'USDT',
          latencyMs: Date.now() - started,
          error: `HTTP ${res.status}`,
          integrated: true,
        };
      }
      const rawBal = json.balance ?? json.balance_usdt ?? json.data?.balance ?? 0;
      return {
        ok: true,
        balanceUsdt: new Decimal(rawBal).toFixed(4),
        currency: String(json.currency || 'USDT'),
        latencyMs: Date.now() - started,
        integrated: true,
      };
    } catch (err: any) {
      return {
        ok: false,
        currency: 'USDT',
        latencyMs: Date.now() - started,
        error: err?.message || 'NETWORK_ERROR',
        integrated: true,
      };
    }
  }

  public async catalogSync(ctx: DriverContext): Promise<DriverCatalogResult> {
    const started = Date.now();
    if (this.isPlaceholderEndpoint(ctx.baseUrl) && !ctx.fetchFn) {
      return {
        ok: false,
        products: [],
        latencyMs: 0,
        error: `${this.displayName} catalog sync awaiting live API integration.`,
        integrated: false,
      };
    }

    try {
      const fetchImpl = ctx.fetchFn || fetch;
      const res = await fetchImpl(`${ctx.baseUrl.replace(/\/+$/, '')}/products`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(ctx.apiKey ? { Authorization: `Bearer ${ctx.apiKey}` } : {}),
        },
      });
      const json: any = await res.json().catch(() => null);
      const products: SupplierRawProduct[] = Array.isArray(json)
        ? json
        : Array.isArray(json?.products)
          ? json.products
          : Array.isArray(json?.data)
            ? json.data
            : [];
      return {
        ok: res.ok && Array.isArray(products),
        products,
        latencyMs: Date.now() - started,
        error: res.ok ? undefined : `HTTP ${res.status}`,
        integrated: true,
      };
    } catch (err: any) {
      return {
        ok: false,
        products: [],
        latencyMs: Date.now() - started,
        error: err?.message || 'NETWORK_ERROR',
        integrated: true,
      };
    }
  }

  public async priceSync(ctx: DriverContext): Promise<DriverPriceSyncResult> {
    const started = Date.now();
    const cat = await this.catalogSync(ctx);
    return {
      ok: cat.ok,
      updatedItems: cat.products.map(p => ({
        supplierProductId: String(p.id),
        costUsdt: new Decimal(p.your_cost ?? p.price_usdt ?? 0).toFixed(4),
      })),
      latencyMs: Date.now() - started,
      error: cat.error,
      integrated: cat.integrated,
    };
  }

  public async stockCheck(ctx: DriverContext, supplierProductId: string): Promise<DriverStockCheckResult> {
    const started = Date.now();
    const cat = await this.catalogSync(ctx);
    if (!cat.ok) {
      return {
        ok: false,
        inStock: false,
        stock: 0,
        isUnlimited: false,
        latencyMs: Date.now() - started,
        error: cat.error,
        integrated: cat.integrated,
      };
    }
    const found = cat.products.find(p => String(p.id) === String(supplierProductId));
    const stock = Number(found?.stock ?? found?.stock_quantity ?? 0);
    const isUnlimited = Boolean(found?.is_unlimited || stock > 1000);
    return {
      ok: true,
      inStock: Boolean(found && (isUnlimited || stock > 0)),
      stock: Number.isFinite(stock) ? stock : 0,
      isUnlimited,
      latencyMs: Date.now() - started,
      integrated: cat.integrated,
    };
  }

  public async quote(
    ctx: DriverContext,
    params: { supplierProductId: string | number; quantity: number }
  ): Promise<DriverQuoteResult> {
    const started = Date.now();
    const qty = Math.max(1, Math.floor(params.quantity || 1));
    const pid = String(params.supplierProductId);
    const cat = await this.catalogSync(ctx);
    if (!cat.ok) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'UNAVAILABLE',
        error: cat.error,
        integrated: cat.integrated,
      };
    }
    const found = cat.products.find(p => String(p.id) === pid);
    if (!found) {
      return {
        ok: false,
        supplierProductId: pid,
        quantity: qty,
        currency: 'USDT',
        inStock: false,
        latencyMs: Date.now() - started,
        source: 'LIVE_CATALOG',
        error: 'Product not listed in supplier catalog',
        integrated: cat.integrated,
      };
    }
    const unit = new Decimal(found.your_cost ?? found.price_usdt ?? 0);
    const stock = Number(found.stock ?? found.stock_quantity ?? 0);
    const isUnlimited = Boolean(found.is_unlimited || stock > 1000);
    return {
      ok: true,
      supplierProductId: pid,
      quantity: qty,
      unitCostUsdt: unit.toFixed(4),
      totalCostUsdt: unit.times(qty).toFixed(4),
      currency: 'USDT',
      inStock: isUnlimited || stock >= qty,
      availableStock: Number.isFinite(stock) ? stock : 0,
      isUnlimited,
      latencyMs: Date.now() - started,
      source: 'LIVE_CATALOG',
      integrated: cat.integrated,
    };
  }

  public async purchase(ctx: DriverContext, payload: SupplierOrderPayload): Promise<SupplierOrderResponse> {
    if (ctx.delegates && (!this.isPlaceholderEndpoint(ctx.baseUrl) || ctx.fetchFn)) {
      return await ctx.delegates.placeOrderDirect(payload, ctx.baseUrl);
    }
    return {
      success: false,
      status: 'failed',
      error_code: 'SUPPLIER_UNAVAILABLE',
      message: `${this.displayName} API driver is in scaffold mode (not yet integrated).`,
    };
  }

  public async orderRecovery(
    _ctx: DriverContext,
    _params: { supplierOrderRef?: string | null; idempotencyKey?: string | null }
  ): Promise<SupplierOrderLookupResult> {
    return {
      ok: false,
      found: false,
      httpStatus: 0,
      lookupMethod: 'NONE',
      status: 'error',
      delivered_items: [],
      error_code: 'NOT_INTEGRATED',
      message: `${this.displayName} order recovery awaiting live API binding.`,
    };
  }

  public async diagnostics(ctx: DriverContext): Promise<DriverDiagnosticsResult> {
    const health = await this.healthCheck(ctx);
    return {
      ok: health.ok,
      driverKey: this.driverKey,
      supplierId: ctx.supplierId,
      integrated: health.integrated,
      apiStatus: health.apiStatus,
      latencyMs: health.latencyMs,
      checks: [
        {
          name: 'Driver Registration',
          ok: true,
          detail: `${this.displayName} (${this.driverKey}) loaded`,
        },
        {
          name: 'Integration Readiness',
          ok: health.integrated && health.ok,
          detail: health.message,
        },
        {
          name: 'Driver Contract Methods',
          ok: true,
          detail: 'Health / Balance / Catalog / Quote / Price / Stock / Purchase / Recovery / Diagnostics ready',
        },
      ],
    };
  }
}

export class SupplierDriverRegistry {
  private drivers = new Map<string, ISupplierDriver>();

  constructor() {
    this.register(new AiToolShopDriver());
    this.register(new VenteBotDriver());
    this.register(new NyStoreDriver());
    this.register(new CupponsHubDriver());
    this.register(new ZFourDriver());
    this.register(new AIVaultHubDriver());
  }

  public register(driver: ISupplierDriver): void {
    this.drivers.set(driver.driverKey.toLowerCase(), driver);
  }

  public getDriver(driverKey?: string | null): ISupplierDriver {
    const clean = String(driverKey || 'aitoolshop').trim().toLowerCase();
    const existing = this.drivers.get(clean);
    if (existing) return existing;
    return new ScaffoldSupplierDriver(clean, driverKey || clean);
  }

  public listDriverKeys(): string[] {
    return Array.from(this.drivers.keys());
  }
}

export const supplierDriverRegistry = new SupplierDriverRegistry();
