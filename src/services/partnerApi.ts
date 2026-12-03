import crypto from 'crypto';
import Decimal from 'decimal.js';
import { db } from '../db/index.js';
import { createLogger } from './logger.js';

const logger = createLogger('PartnerApiService');

export interface PartnerApiClientDTO {
  id: string;
  name: string;
  keyPrefix: string;
  userId: string;
  scopes: string[];
  isActive: boolean;
  rateLimitPerMin: number;
  requestsToday: number;
  totalRequests: number;
  ordersToday: number;
  totalOrders: number;
  revenueTodayUsdt: string;
  totalRevenueUsdt: string;
  metricsDay: string;
  lastUsedAt: string | null;
  rotatedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface PartnerApiDashboardSummary {
  totalPartners: number;
  activePartners: number;
  revokedPartners: number;
  requestsToday: number;
  totalRequests: number;
  ordersToday: number;
  totalOrders: number;
  revenueTodayUsdt: string;
  totalRevenueUsdt: string;
  partners: PartnerApiClientDTO[];
}

export interface RateLimitCheckResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetEpochSeconds: number;
  currentCount: number;
}

export class PartnerApiService {
  private rateBuckets = new Map<string, { minuteBucket: number; count: number }>();
  private schemaVerified = false;

  public getCurrentUtcDay(): string {
    return new Date().toISOString().slice(0, 10);
  }

  public async ensureSchemaColumns(): Promise<void> {
    if (this.schemaVerified) return;
    const alterStatements = [
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS key_prefix VARCHAR(32)`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS rate_limit_per_min INT NOT NULL DEFAULT 120`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS requests_today INT NOT NULL DEFAULT 0`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS total_requests INT NOT NULL DEFAULT 0`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS orders_today INT NOT NULL DEFAULT 0`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS total_orders INT NOT NULL DEFAULT 0`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS revenue_today_usdt NUMERIC(18, 4) NOT NULL DEFAULT 0`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS total_revenue_usdt NUMERIC(18, 4) NOT NULL DEFAULT 0`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS metrics_day VARCHAR(16)`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS rotated_at TIMESTAMP`,
      `ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMP`,
    ];
    for (const stmt of alterStatements) {
      await db.query(stmt).catch(() => {});
    }
    this.schemaVerified = true;
  }

  /**
   * Generates a new live MASTER XERO Partner API Key (`mx_live_<32 hex chars>`),
   * its SHA-256 hash (`keyHash`), and masked display prefix (`keyPrefix`).
   */
  public generateRawPartnerKey(): { rawKey: string; keyHash: string; keyPrefix: string } {
    const tokenHex = crypto.randomBytes(16).toString('hex');
    const rawKey = `mx_live_${tokenHex}`;
    const keyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    const keyPrefix = `mx_live_${tokenHex.slice(0, 6)}...${tokenHex.slice(-4)}`;
    return { rawKey, keyHash, keyPrefix };
  }

  private mapRowToDTO(row: any, currentDay = this.getCurrentUtcDay()): PartnerApiClientDTO {
    const isSameDay = row.metrics_day === currentDay;
    const requestsToday = isSameDay ? Number(row.requests_today || 0) : 0;
    const ordersToday = isSameDay ? Number(row.orders_today || 0) : 0;
    const revenueToday = isSameDay ? new Decimal(row.revenue_today_usdt || '0') : new Decimal(0);
    const totalRevenue = new Decimal(row.total_revenue_usdt || '0');

    return {
      id: String(row.id),
      name: String(row.name || 'Partner'),
      keyPrefix: String(row.key_prefix || 'mx_live_****'),
      userId: String(row.user_id),
      scopes: String(row.scopes || 'read,order,wallet,stats')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean),
      isActive: Boolean(row.is_active),
      rateLimitPerMin: Math.max(1, Number(row.rate_limit_per_min || 120)),
      requestsToday,
      totalRequests: Number(row.total_requests || 0),
      ordersToday,
      totalOrders: Number(row.total_orders || 0),
      revenueTodayUsdt: revenueToday.toFixed(2),
      totalRevenueUsdt: totalRevenue.toFixed(2),
      metricsDay: currentDay,
      lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
      rotatedAt: row.rotated_at ? new Date(row.rotated_at).toISOString() : null,
      revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
    };
  }

  private async ensureBoundPartnerUser(userId: string, partnerName: string): Promise<string> {
    const cleanUserId = String(userId || '').trim();
    if (!cleanUserId) {
      throw new Error('Valid userId is required for partner account binding.');
    }

    const numericTgId = /^\d+$/.test(cleanUserId)
      ? cleanUserId
      : String(
          900000000 +
            (Number.parseInt(
              crypto.createHash('sha256').update(cleanUserId, 'utf8').digest('hex').slice(0, 7),
              16
            ) %
              89999999)
        );

    await db.query(
      `INSERT INTO users (id, telegram_id, username, first_name)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [cleanUserId, numericTgId, cleanUserId.slice(0, 48), partnerName.slice(0, 64)]
    );

    await db.query(
      `INSERT INTO wallets (id, user_id, balance, locked_balance)
       VALUES ($1, $2, 0, 0)
       ON CONFLICT (user_id) DO NOTHING`,
      [`wal_${cleanUserId}`, cleanUserId]
    );

    return cleanUserId;
  }

  /**
   * Create a new Verified Partner API Client and return the one-time raw `mx_live_xxxxx` key.
   */
  public async createPartner(params: {
    name: string;
    userId?: string;
    rateLimitPerMin?: number;
    scopes?: string[];
    adminId?: string;
  }): Promise<{ partner: PartnerApiClientDTO; rawApiKey: string }> {
    const cleanName = String(params.name || '').trim();
    if (!cleanName || cleanName.length > 96) {
      throw new Error('Partner name must be between 1 and 96 characters.');
    }

    const rateLimit =
      params.rateLimitPerMin !== undefined
        ? Math.max(1, Math.min(10000, Math.round(Number(params.rateLimitPerMin))))
        : 120;

    if (!Number.isFinite(rateLimit) || rateLimit < 1) {
      throw new Error('Rate limit must be between 1 and 10000 requests/min.');
    }

    const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
    const partnerId = `mxp_${suffix}`;
    const defaultUserId =
      params.userId && params.userId.trim()
        ? params.userId.trim()
        : String(910000000 + Math.floor(Math.random() * 80000000));

    const boundUserId = await this.ensureBoundPartnerUser(defaultUserId, cleanName);
    await this.ensureSchemaColumns();
    const { rawKey, keyHash, keyPrefix } = this.generateRawPartnerKey();
    const scopesStr =
      Array.isArray(params.scopes) && params.scopes.length > 0
        ? params.scopes.join(',')
        : 'read,order,wallet,stats';
    const currentDay = this.getCurrentUtcDay();

    await db.query(
      `INSERT INTO api_clients (
        id, name, key_hash, key_prefix, user_id, scopes, is_active,
        rate_limit_per_min, requests_today, total_requests,
        orders_today, total_orders, revenue_today_usdt, total_revenue_usdt,
        metrics_day, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, 0, 0, 0, 0, 0, 0, $8, CURRENT_TIMESTAMP)`,
      [partnerId, cleanName, keyHash, keyPrefix, boundUserId, scopesStr, rateLimit, currentDay]
    );

    const adminId = params.adminId || 'ADMIN';
    await db
      .query(
        `INSERT INTO admin_audit_logs (id, admin_id, action, target_entity, target_id, details)
         VALUES ($1, $2, 'CREATE_PARTNER_API_KEY', 'api_clients', $3, $4)`,
        [
          `aud_mxp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          adminId,
          partnerId,
          JSON.stringify({ name: cleanName, userId: boundUserId, keyPrefix, rateLimitPerMin: rateLimit }),
        ]
      )
      .catch(() => {});

    const created = await this.getPartnerById(partnerId);
    if (!created) {
      throw new Error('Failed to load newly created partner record.');
    }

    logger.info('Created Partner API key', { partnerId, name: cleanName, keyPrefix, rateLimit });
    return { partner: created, rawApiKey: rawKey };
  }

  /**
   * Rotate an existing Partner API Key (`mx_live_xxxxx`), invalidating the previous key hash immediately.
   */
  public async rotatePartnerKey(
    partnerId: string,
    adminId = 'ADMIN'
  ): Promise<{ partner: PartnerApiClientDTO; rawApiKey: string }> {
    const existing = await this.getPartnerById(partnerId);
    if (!existing) {
      throw new Error(`Partner ${partnerId} not found.`);
    }

    const { rawKey, keyHash, keyPrefix } = this.generateRawPartnerKey();
    await db.query(
      `UPDATE api_clients
       SET key_hash = $1,
           key_prefix = $2,
           is_active = TRUE,
           rotated_at = CURRENT_TIMESTAMP,
           revoked_at = NULL
       WHERE id = $3`,
      [keyHash, keyPrefix, partnerId]
    );

    this.rateBuckets.delete(partnerId);

    await db
      .query(
        `INSERT INTO admin_audit_logs (id, admin_id, action, target_entity, target_id, details)
         VALUES ($1, $2, 'ROTATE_PARTNER_API_KEY', 'api_clients', $3, $4)`,
        [
          `aud_mxr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          adminId,
          partnerId,
          JSON.stringify({ name: existing.name, newKeyPrefix: keyPrefix }),
        ]
      )
      .catch(() => {});

    const updated = await this.getPartnerById(partnerId);
    if (!updated) {
      throw new Error(`Partner ${partnerId} not found after rotation.`);
    }

    logger.info('Rotated Partner API key', { partnerId, keyPrefix });
    return { partner: updated, rawApiKey: rawKey };
  }

  /**
   * Revoke or Reactivate a Partner API key.
   */
  public async setPartnerStatus(
    partnerId: string,
    isActive: boolean,
    adminId = 'ADMIN'
  ): Promise<PartnerApiClientDTO> {
    const existing = await this.getPartnerById(partnerId);
    if (!existing) {
      throw new Error(`Partner ${partnerId} not found.`);
    }

    await db.query(
      `UPDATE api_clients
       SET is_active = $1,
           revoked_at = CASE WHEN $1 = FALSE THEN CURRENT_TIMESTAMP ELSE NULL END
       WHERE id = $2`,
      [Boolean(isActive), partnerId]
    );

    await db
      .query(
        `INSERT INTO admin_audit_logs (id, admin_id, action, target_entity, target_id, details)
         VALUES ($1, $2, $3, 'api_clients', $4, $5)`,
        [
          `aud_mxs_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          adminId,
          isActive ? 'ACTIVATE_PARTNER_API_KEY' : 'REVOKE_PARTNER_API_KEY',
          partnerId,
          JSON.stringify({ name: existing.name, isActive: Boolean(isActive) }),
        ]
      )
      .catch(() => {});

    const updated = await this.getPartnerById(partnerId);
    if (!updated) {
      throw new Error(`Partner ${partnerId} not found after status change.`);
    }
    return updated;
  }

  /**
   * Update per-partner rate limit (requests per minute).
   */
  public async setPartnerRateLimit(
    partnerId: string,
    rateLimitPerMin: number,
    adminId = 'ADMIN'
  ): Promise<PartnerApiClientDTO> {
    const cleanLimit = Math.round(Number(rateLimitPerMin));
    if (!Number.isFinite(cleanLimit) || cleanLimit < 1 || cleanLimit > 10000) {
      throw new Error('Rate limit must be an integer between 1 and 10000 requests/min.');
    }

    const existing = await this.getPartnerById(partnerId);
    if (!existing) {
      throw new Error(`Partner ${partnerId} not found.`);
    }

    await db.query(`UPDATE api_clients SET rate_limit_per_min = $1 WHERE id = $2`, [cleanLimit, partnerId]);

    await db
      .query(
        `INSERT INTO admin_audit_logs (id, admin_id, action, target_entity, target_id, details)
         VALUES ($1, $2, 'SET_PARTNER_RATE_LIMIT', 'api_clients', $3, $4)`,
        [
          `aud_mxl_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          adminId,
          partnerId,
          JSON.stringify({ name: existing.name, rateLimitPerMin: cleanLimit }),
        ]
      )
      .catch(() => {});

    const updated = await this.getPartnerById(partnerId);
    if (!updated) {
      throw new Error(`Partner ${partnerId} not found after rate limit update.`);
    }
    return updated;
  }

  /**
   * Enforce per-minute rate limit and record API request analytics for a partner client.
   */
  public async checkAndRecordRequest(clientId: string, rateLimitPerMin: number): Promise<RateLimitCheckResult> {
    const limit = Math.max(1, Number(rateLimitPerMin || 120));
    const nowMs = Date.now();
    const minuteBucket = Math.floor(nowMs / 60_000);
    const resetEpochSeconds = (minuteBucket + 1) * 60;

    if (this.rateBuckets.size > 500) {
      for (const [key, bucket] of this.rateBuckets.entries()) {
        if (bucket.minuteBucket < minuteBucket) {
          this.rateBuckets.delete(key);
        }
      }
    }

    const curr = this.rateBuckets.get(clientId);
    let count = 1;
    if (curr && curr.minuteBucket === minuteBucket) {
      count = curr.count + 1;
      curr.count = count;
    } else {
      this.rateBuckets.set(clientId, { minuteBucket, count: 1 });
    }

    const allowed = count <= limit;
    const remaining = Math.max(0, limit - count);

    if (allowed) {
      const today = this.getCurrentUtcDay();
      await db
        .query(
          `UPDATE api_clients
           SET requests_today = CASE WHEN metrics_day = $1 THEN COALESCE(requests_today, 0) + 1 ELSE 1 END,
               orders_today = CASE WHEN metrics_day = $1 THEN COALESCE(orders_today, 0) ELSE 0 END,
               revenue_today_usdt = CASE WHEN metrics_day = $1 THEN COALESCE(revenue_today_usdt, 0) ELSE 0 END,
               total_requests = COALESCE(total_requests, 0) + 1,
               metrics_day = $1,
               last_used_at = CURRENT_TIMESTAMP
           WHERE id = $2`,
          [today, clientId]
        )
        .catch(() => {});
    }

    return {
      allowed,
      limit,
      remaining,
      resetEpochSeconds,
      currentCount: count,
    };
  }

  /**
   * Record a completed partner order and its USDT revenue in `api_clients`.
   */
  public async recordPartnerOrder(clientId: string, revenueUsdt: Decimal | number | string): Promise<void> {
    const revDec = new Decimal(revenueUsdt || '0');
    const today = this.getCurrentUtcDay();
    await db
      .query(
        `UPDATE api_clients
         SET orders_today = CASE WHEN metrics_day = $1 THEN COALESCE(orders_today, 0) + 1 ELSE 1 END,
             total_orders = COALESCE(total_orders, 0) + 1,
             revenue_today_usdt = CASE WHEN metrics_day = $1 THEN COALESCE(revenue_today_usdt, 0) + $2 ELSE $2 END,
             total_revenue_usdt = COALESCE(total_revenue_usdt, 0) + $2,
             metrics_day = $1,
             last_used_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [today, revDec.toFixed(4), clientId]
      )
      .catch(err => {
        logger.warn('Failed to record partner order analytics', { clientId, error: err?.message });
      });
  }

  public async getPartnerById(partnerId: string): Promise<PartnerApiClientDTO | null> {
    await this.ensureSchemaColumns();
    const row = await db.queryRow<any>('SELECT * FROM api_clients WHERE id = $1', [partnerId]);
    if (!row) return null;
    return this.mapRowToDTO(row);
  }

  public async listPartners(): Promise<PartnerApiClientDTO[]> {
    await this.ensureSchemaColumns();
    const res = await db.query<any>('SELECT * FROM api_clients ORDER BY created_at DESC');
    const currentDay = this.getCurrentUtcDay();
    return res.rows.map(r => this.mapRowToDTO(r, currentDay));
  }

  public async getDashboardSummary(): Promise<PartnerApiDashboardSummary> {
    const partners = await this.listPartners();
    let activePartners = 0;
    let revokedPartners = 0;
    let requestsToday = 0;
    let totalRequests = 0;
    let ordersToday = 0;
    let totalOrders = 0;
    let revenueTodayDec = new Decimal(0);
    let totalRevenueDec = new Decimal(0);

    for (const p of partners) {
      if (p.isActive) activePartners++;
      else revokedPartners++;
      requestsToday += p.requestsToday;
      totalRequests += p.totalRequests;
      ordersToday += p.ordersToday;
      totalOrders += p.totalOrders;
      revenueTodayDec = revenueTodayDec.plus(new Decimal(p.revenueTodayUsdt || '0'));
      totalRevenueDec = totalRevenueDec.plus(new Decimal(p.totalRevenueUsdt || '0'));
    }

    return {
      totalPartners: partners.length,
      activePartners,
      revokedPartners,
      requestsToday,
      totalRequests,
      ordersToday,
      totalOrders,
      revenueTodayUsdt: revenueTodayDec.toFixed(2),
      totalRevenueUsdt: totalRevenueDec.toFixed(2),
      partners,
    };
  }

  public async getPartnerByUserId(userId: string): Promise<PartnerApiClientDTO | null> {
    await this.ensureSchemaColumns();
    const row = await db.queryRow<any>('SELECT * FROM api_clients WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [userId]);
    if (!row) return null;
    return this.mapRowToDTO(row);
  }

  public async getOrCreatePartnerForUser(userId: string, name = 'Developer Partner'): Promise<{ partner: PartnerApiClientDTO; rawApiKey?: string; created: boolean }> {
    const existing = await this.getPartnerByUserId(userId);
    if (existing) {
      return { partner: existing, created: false };
    }
    const created = await this.createPartner({
      name: `${name} (${userId})`,
      userId,
      rateLimitPerMin: 120,
      adminId: `USER_${userId}`,
    });
    return { partner: created.partner, rawApiKey: created.rawApiKey, created: true };
  }

  public async rotatePartnerKeyForUser(userId: string): Promise<{ partner: PartnerApiClientDTO; rawApiKey: string }> {
    const existing = await this.getPartnerByUserId(userId);
    if (!existing) {
      const created = await this.getOrCreatePartnerForUser(userId);
      if (created.rawApiKey) {
        return { partner: created.partner, rawApiKey: created.rawApiKey };
      }
      throw new Error('Partner API key not found for user.');
    }
    return this.rotatePartnerKey(existing.id, `USER_${userId}`);
  }

  public async setPartnerStatusForUser(userId: string, isActive: boolean): Promise<PartnerApiClientDTO> {
    const existing = await this.getPartnerByUserId(userId);
    if (!existing) {
      throw new Error('Partner API key not found for user.');
    }
    return this.setPartnerStatus(existing.id, isActive, `USER_${userId}`);
  }
}

export const partnerApiService = new PartnerApiService();


