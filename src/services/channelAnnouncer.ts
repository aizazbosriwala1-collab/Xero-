import { db } from '../db/index.js';
import { redis } from './redis.js';
import { promotionService } from './promotion.js';
import { telegramClient } from '../telegram/client.js';
import { ButtonBuilder } from '../telegram/buttonBuilder.js';
import { createLogger } from './logger.js';

const logger = createLogger('ChannelAnnouncer');

export type AnnouncementEventType =
  | 'NEW_PRODUCT'
  | 'NEW_PLAN'
  | 'PRICE_CHANGED'
  | 'NEW_CATEGORY'
  | 'XERO_SERVICE';

export interface AnnouncementChannelEntry {
  id: string;
  channelIdentifier: string;
  title: string;
  botIsAdmin: boolean;
  canPostMessages: boolean;
}

export interface ChannelAnnouncementConfig {
  enabled: boolean;
  channels: AnnouncementChannelEntry[];
  includeDeepLink: boolean;
  announcePriceChanges: boolean;
  lastAnnouncedAt: string | null;
}

export interface ChannelAnnouncementEvent {
  type: AnnouncementEventType;
  title: string;
  categoryName?: string;
  familyName?: string;
  oldPriceUsdt?: string;
  priceUsdt?: string;
  productId?: string;
  instantDelivery?: boolean;
}

export interface ChannelAnnouncementResult {
  skipped: boolean;
  reason?: string;
  sentCount: number;
  failedCount: number;
  results: Array<{ channelIdentifier: string; ok: boolean; messageId?: number; error?: string }>;
  messagePreview: string;
}

export class ChannelAnnouncerService {
  private readonly cfgKey = 'channel_announcement_config';
  private readonly cacheKey = 'ch_ann:cfg';

  private cleanMarkdown(raw: string): string {
    return String(raw || '').replace(/([_*`\[])/g, '\\$1').trim();
  }

  public async getConfig(): Promise<ChannelAnnouncementConfig> {
    try {
      const cached = await redis.getHot(this.cacheKey, 4000);
      if (cached) return JSON.parse(cached) as ChannelAnnouncementConfig;
    } catch {
      // Cache miss
    }

    const row = await db.queryRow<any>('SELECT value FROM system_settings WHERE key = $1', [this.cfgKey]);
    const raw = typeof row?.value === 'string' ? JSON.parse(row.value) : row?.value || {};
    const cfg: ChannelAnnouncementConfig = {
      enabled: Boolean(raw.enabled),
      channels: Array.isArray(raw.channels) ? raw.channels : [],
      includeDeepLink: raw.includeDeepLink !== false,
      announcePriceChanges: raw.announcePriceChanges !== false,
      lastAnnouncedAt: raw.lastAnnouncedAt || null,
    };
    await redis.set(this.cacheKey, JSON.stringify(cfg), 60).catch(() => {});
    return cfg;
  }

  private async saveConfig(next: ChannelAnnouncementConfig, adminId: string, action: string): Promise<ChannelAnnouncementConfig> {
    await db.query(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP)
       ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP`,
      [this.cfgKey, JSON.stringify(next)]
    );

    if (adminId !== 'SYSTEM') {
      await db.query(
        `INSERT INTO admin_audit_logs (id, admin_id, action, target_entity, target_id, details)
         VALUES ($1, $2, $3, 'system_settings', $4, $5)`,
        [
          `aud_ca_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          adminId,
          action,
          this.cfgKey,
          JSON.stringify({ enabled: next.enabled, channelsCount: next.channels.length }),
        ]
      ).catch(() => {});
    }

    await redis.del(this.cacheKey).catch(() => {});
    return next;
  }

  public async setEnabled(enabled: boolean, adminId: string): Promise<ChannelAnnouncementConfig> {
    const curr = await this.getConfig();
    return await this.saveConfig({ ...curr, enabled: Boolean(enabled) }, adminId, 'TOGGLE_CHANNEL_ANNOUNCEMENTS');
  }

  public async setIncludeDeepLink(includeDeepLink: boolean, adminId: string): Promise<ChannelAnnouncementConfig> {
    const curr = await this.getConfig();
    return await this.saveConfig({ ...curr, includeDeepLink: Boolean(includeDeepLink) }, adminId, 'UPDATE_CHANNEL_ANNOUNCEMENTS');
  }

  public async setAnnouncePriceChanges(announcePriceChanges: boolean, adminId: string): Promise<ChannelAnnouncementConfig> {
    const curr = await this.getConfig();
    return await this.saveConfig(
      { ...curr, announcePriceChanges: Boolean(announcePriceChanges) },
      adminId,
      'UPDATE_CHANNEL_ANNOUNCEMENTS'
    );
  }

  public async addChannel(
    channelIdentifier: string,
    adminId: string,
    titleOverride?: string
  ): Promise<AnnouncementChannelEntry> {
    const cleanIdent = channelIdentifier.trim();
    if (!cleanIdent || (!cleanIdent.startsWith('@') && !/^-?\d{5,20}$/.test(cleanIdent))) {
      throw new Error('Channel identifier must be @ChannelUsername or numeric chat ID (e.g. -1001234567890).');
    }

    const check = await promotionService.verifyBotIsChannelAdmin(cleanIdent).catch(() => ({
      botIsAdmin: false,
      canPostMessages: false,
      title: undefined,
      status: 'unknown',
    }));

    const curr = await this.getConfig();
    const existingIdx = curr.channels.findIndex(
      c => c.channelIdentifier.toLowerCase() === cleanIdent.toLowerCase()
    );

    const entry: AnnouncementChannelEntry = {
      id: existingIdx >= 0 ? curr.channels[existingIdx].id : `ach_${Date.now().toString(36)}${Math.random().toString(36).substring(2, 5)}`,
      channelIdentifier: cleanIdent,
      title: (titleOverride?.trim() || check.title || cleanIdent).slice(0, 64),
      botIsAdmin: Boolean(check.botIsAdmin),
      canPostMessages: Boolean(check.canPostMessages),
    };

    const nextChannels = [...curr.channels];
    if (existingIdx >= 0) {
      nextChannels[existingIdx] = entry;
    } else {
      nextChannels.push(entry);
    }

    await this.saveConfig({ ...curr, channels: nextChannels }, adminId, 'ADD_ANNOUNCEMENT_CHANNEL');
    return entry;
  }

  public async importFromPromoChannels(adminId: string): Promise<number> {
    const promoChannels = await promotionService.listChannels(false);
    const curr = await this.getConfig();
    const seen = new Set(curr.channels.map(c => c.channelIdentifier.toLowerCase()));
    let added = 0;
    const nextChannels = [...curr.channels];

    for (const pc of promoChannels) {
      if (!seen.has(pc.channelIdentifier.toLowerCase())) {
        seen.add(pc.channelIdentifier.toLowerCase());
        nextChannels.push({
          id: `ach_${Date.now().toString(36)}_${added}`,
          channelIdentifier: pc.channelIdentifier,
          title: pc.title,
          botIsAdmin: pc.botIsAdmin,
          canPostMessages: pc.canPostMessages,
        });
        added++;
      }
    }

    if (added > 0) {
      await this.saveConfig({ ...curr, channels: nextChannels }, adminId, 'IMPORT_ANNOUNCEMENT_CHANNELS');
    }
    return added;
  }

  public async removeChannel(channelId: string, adminId: string): Promise<boolean> {
    const curr = await this.getConfig();
    const filtered = curr.channels.filter(c => c.id !== channelId);
    if (filtered.length === curr.channels.length) return false;
    await this.saveConfig({ ...curr, channels: filtered }, adminId, 'REMOVE_ANNOUNCEMENT_CHANNEL');
    return true;
  }

  public formatAnnouncementMessage(
    event: ChannelAnnouncementEvent,
    botUsername?: string,
    includeDeepLink = true
  ): { text: string; replyMarkup?: any } {
    const headlineMap: Record<AnnouncementEventType, string> = {
      NEW_PRODUCT: '🚀 *NEW PRODUCT*',
      NEW_PLAN: '🚀 *NEW PLAN ADDED*',
      PRICE_CHANGED: '💰 *PRICE UPDATE*',
      NEW_CATEGORY: '🗂️ *NEW CATEGORY LAUNCHED*',
      XERO_SERVICE: '👑 *XERO EXCLUSIVE SERVICE*',
    };
    const headline = headlineMap[event.type] || '🚀 *NEW PRODUCT*';
    const cleanTitle = this.cleanMarkdown(event.title || 'New Digital Service');

    const lines: string[] = [
      headline,
      '',
      `📦 *${cleanTitle}*`,
    ];

    if (event.familyName) {
      lines.push(`🧩 *Family:* ${this.cleanMarkdown(event.familyName)}`);
    }
    if (event.categoryName) {
      lines.push(`🗂️ *Category:* ${this.cleanMarkdown(event.categoryName)}`);
    }
    if (event.type === 'PRICE_CHANGED' && event.oldPriceUsdt && String(event.oldPriceUsdt).trim() !== '') {
      lines.push(`💸 *Previous Price:* \`$${String(event.oldPriceUsdt).trim()} USDT\``);
    }
    if (event.priceUsdt !== undefined && event.priceUsdt !== null && String(event.priceUsdt).trim() !== '') {
      const priceLabel = event.type === 'PRICE_CHANGED' ? 'New Price' : 'Price';
      lines.push(`💰 *${priceLabel}:* \`$${String(event.priceUsdt).trim()} USDT\``);
    }
    if (event.instantDelivery !== false) {
      lines.push(`⚡ *Instant Delivery*`);
    }
    lines.push('');
    lines.push('🔥 *Available Now*');

    const text = lines.join('\n');

    let replyMarkup: any;
    if (includeDeepLink) {
      const startParam = event.productId ? `orders_${event.productId}` : 'shop';
      if (botUsername) {
        replyMarkup = {
          inline_keyboard: [
            [
              {
                text: event.productId ? '🛍 View & Order Now' : '🛍 Open Store',
                url: `https://t.me/${botUsername}?start=${startParam}`,
              },
            ],
          ],
        };
      } else {
        replyMarkup = {
          inline_keyboard: [
            ButtonBuilder.buildActionRow([
              ButtonBuilder.buildButton({
                text: event.productId ? 'View & Order' : 'Open Store',
                fallbackEmoji: '🛍',
                style: 'success',
                callbackData: event.productId ? `p:${event.productId}:all:1` : 'm:prod',
                forceVisible: true,
              }),
            ]),
          ],
        };
      }
    }

    return { text, replyMarkup };
  }

  public async announce(
    event: ChannelAnnouncementEvent,
    adminId = 'SYSTEM',
    options?: { forceEvenIfDisabled?: boolean }
  ): Promise<ChannelAnnouncementResult> {
    const cfg = await this.getConfig();
    const botUsername = await telegramClient.getActiveBotUsername().catch(() => undefined);
    const { text, replyMarkup } = this.formatAnnouncementMessage(event, botUsername, cfg.includeDeepLink);

    if (!cfg.enabled && !options?.forceEvenIfDisabled) {
      return {
        skipped: true,
        reason: 'Auto channel announcements are disabled.',
        sentCount: 0,
        failedCount: 0,
        results: [],
        messagePreview: text,
      };
    }

    if (event.type === 'PRICE_CHANGED' && !cfg.announcePriceChanges && !options?.forceEvenIfDisabled) {
      return {
        skipped: true,
        reason: 'Price change channel announcements are disabled.',
        sentCount: 0,
        failedCount: 0,
        results: [],
        messagePreview: text,
      };
    }

    if (cfg.channels.length === 0) {
      return {
        skipped: true,
        reason: 'No target announcement channels configured.',
        sentCount: 0,
        failedCount: 0,
        results: [],
        messagePreview: text,
      };
    }

    const results: Array<{ channelIdentifier: string; ok: boolean; messageId?: number; error?: string }> = [];
    let sentCount = 0;
    let failedCount = 0;

    for (const ch of cfg.channels) {
      try {
        const res = await telegramClient.sendMessage(ch.channelIdentifier, text, {
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
        const ok = Boolean(res?.ok);
        if (ok) {
          sentCount++;
          results.push({
            channelIdentifier: ch.channelIdentifier,
            ok: true,
            messageId: res?.result?.message_id ? Number(res.result.message_id) : undefined,
          });
        } else {
          failedCount++;
          results.push({
            channelIdentifier: ch.channelIdentifier,
            ok: false,
            error: String(res?.description || 'Telegram sendMessage failed'),
          });
        }
      } catch (err: any) {
        failedCount++;
        results.push({
          channelIdentifier: ch.channelIdentifier,
          ok: false,
          error: err?.message || 'Exception posting announcement',
        });
      }
    }

    if (sentCount > 0) {
      await this.saveConfig({ ...cfg, lastAnnouncedAt: new Date().toISOString() }, adminId, 'CHANNEL_ANNOUNCEMENT_POSTED').catch(() => {});
    }

    logger.info('Channel announcement dispatched', {
      type: event.type,
      title: event.title,
      sentCount,
      failedCount,
    });

    return {
      skipped: false,
      sentCount,
      failedCount,
      results,
      messagePreview: text,
    };
  }

  public async sendTestAnnouncement(adminId: string): Promise<ChannelAnnouncementResult> {
    return await this.announce(
      {
        type: 'XERO_SERVICE',
        title: 'XERO AI Pro Membership',
        categoryName: '👑 XERO Exclusive',
        priceUsdt: '9.99',
        instantDelivery: true,
      },
      adminId,
      { forceEvenIfDisabled: true }
    );
  }
}

export const channelAnnouncerService = new ChannelAnnouncerService();
