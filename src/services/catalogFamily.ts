import crypto from 'crypto';
import Decimal from 'decimal.js';
import { db } from '../db/index.js';
import { redis } from './redis.js';
import { pricingService, ProductCatalogItem } from './pricing.js';
import { channelAnnouncerService } from './channelAnnouncer.js';
import { createLogger } from './logger.js';

const logger = createLogger('CatalogFamilyService');

export const V3_CATEGORY_IDS = [
  'cat_ai-tools',
  'cat_streaming',
  'cat_design',
  'cat_vpn-security',
  'cat_social-media',
  'cat_courses',
  'cat_productivity',
  'cat_email-services',
  'cat_xero-exclusive',
] as const;

export interface PublicPlanDTO {
  id: string;
  name: string;
  planLabel: string;
  tierBadge: string;
  description: string;
  categoryId: string;
  categoryName: string;
  sellingPrice: string;
  stock: number;
  isUnlimited: boolean;
  requiresEmail: boolean;
  duration: string;
  warrantySummary: string;
  isFeatured: boolean;
  isAvailable: boolean;
  sortWeight: number;
}

export interface ProductFamilyDTO {
  familyKey: string;
  familyName: string;
  iconEmoji: string;
  categoryId: string;
  categorySlug: string;
  categoryName: string;
  planCount: number;
  minPrice: string;
  maxPrice: string;
  inStockCount: number;
  isFeatured: boolean;
  plans: PublicPlanDTO[];
  searchText: string;
}

export interface FamilyIndexSnapshot {
  version: string;
  families: ProductFamilyDTO[];
  categoryFamilyCounts: Record<string, number>;
  categoryPlanCounts: Record<string, number>;
  totalFamilies: number;
  totalPlans: number;
}

interface KnownBrandRule {
  pattern: RegExp;
  name: string;
  emoji: string;
  defaultCategoryId?: string;
}

const KNOWN_BRAND_RULES: KnownBrandRule[] = [
  { pattern: /\bmuse(?:[\s._-]*ai)?\b/i, name: 'Muse AI', emoji: '🧠', defaultCategoryId: 'cat_ai-tools' },
  { pattern: /\bchat[\s._-]*gpt|openai\b/i, name: 'ChatGPT', emoji: '🤖', defaultCategoryId: 'cat_ai-tools' },
  { pattern: /\bclaude\b/i, name: 'Claude', emoji: '🧠', defaultCategoryId: 'cat_ai-tools' },
  { pattern: /\bgemini\b/i, name: 'Gemini', emoji: '✨', defaultCategoryId: 'cat_ai-tools' },
  { pattern: /\beleven[\s._-]*labs\b/i, name: 'ElevenLabs', emoji: '🎙️', defaultCategoryId: 'cat_ai-tools' },
  { pattern: /\bmidjourney\b/i, name: 'Midjourney', emoji: '🎨', defaultCategoryId: 'cat_ai-tools' },
  { pattern: /\bperplexity\b/i, name: 'Perplexity', emoji: '🔎', defaultCategoryId: 'cat_ai-tools' },
  { pattern: /\bcursor\b/i, name: 'Cursor', emoji: '💻', defaultCategoryId: 'cat_ai-tools' },
  { pattern: /\bgrok\b/i, name: 'Grok', emoji: '⚡', defaultCategoryId: 'cat_ai-tools' },
  { pattern: /\bcanva\b/i, name: 'Canva', emoji: '🎨', defaultCategoryId: 'cat_design' },
  { pattern: /\bcap[\s._-]*cut\b/i, name: 'CapCut', emoji: '🎬', defaultCategoryId: 'cat_design' },
  { pattern: /\badobe\b/i, name: 'Adobe Creative Cloud', emoji: '🎨', defaultCategoryId: 'cat_design' },
  { pattern: /\bfigma\b/i, name: 'Figma', emoji: '🎨', defaultCategoryId: 'cat_design' },
  { pattern: /\benvato\b/i, name: 'Envato Elements', emoji: '🎨', defaultCategoryId: 'cat_design' },
  { pattern: /\bfreepik\b/i, name: 'Freepik', emoji: '🎨', defaultCategoryId: 'cat_design' },
  { pattern: /\bspotify\b/i, name: 'Spotify', emoji: '🎧', defaultCategoryId: 'cat_streaming' },
  { pattern: /\bnetflix\b/i, name: 'Netflix', emoji: '🎬', defaultCategoryId: 'cat_streaming' },
  { pattern: /\bprime[\s._-]*video|amazon[\s._-]*prime\b/i, name: 'Prime Video', emoji: '🎬', defaultCategoryId: 'cat_streaming' },
  { pattern: /\byoutube\b/i, name: 'YouTube Premium', emoji: '▶️', defaultCategoryId: 'cat_streaming' },
  { pattern: /\bdisney\b/i, name: 'Disney+', emoji: '🎬', defaultCategoryId: 'cat_streaming' },
  { pattern: /\bcrunchyroll\b/i, name: 'Crunchyroll', emoji: '🎬', defaultCategoryId: 'cat_streaming' },
  { pattern: /\bnord[\s._-]*vpn\b/i, name: 'NordVPN', emoji: '🛡️', defaultCategoryId: 'cat_vpn-security' },
  { pattern: /\bexpress[\s._-]*vpn\b/i, name: 'ExpressVPN', emoji: '🛡️', defaultCategoryId: 'cat_vpn-security' },
  { pattern: /\bsurfshark\b/i, name: 'Surfshark VPN', emoji: '🛡️', defaultCategoryId: 'cat_vpn-security' },
  { pattern: /\bproton[\s._-]*vpn\b/i, name: 'Proton VPN', emoji: '🛡️', defaultCategoryId: 'cat_vpn-security' },
  { pattern: /\bnotion\b/i, name: 'Notion', emoji: '💼', defaultCategoryId: 'cat_productivity' },
  { pattern: /\bgrammarly\b/i, name: 'Grammarly', emoji: '💼', defaultCategoryId: 'cat_productivity' },
  { pattern: /\blinkedin\b/i, name: 'LinkedIn Premium', emoji: '💼', defaultCategoryId: 'cat_productivity' },
  { pattern: /\breplit\b/i, name: 'Replit', emoji: '💼', defaultCategoryId: 'cat_productivity' },
  { pattern: /\bmiro\b/i, name: 'Miro', emoji: '💼', defaultCategoryId: 'cat_productivity' },
  { pattern: /\bduolingo\b/i, name: 'Duolingo', emoji: '📚', defaultCategoryId: 'cat_courses' },
  { pattern: /\bcoursera\b/i, name: 'Coursera', emoji: '📚', defaultCategoryId: 'cat_courses' },
  { pattern: /\budemy\b/i, name: 'Udemy', emoji: '📚', defaultCategoryId: 'cat_courses' },
  { pattern: /\bgmail\b/i, name: 'Gmail', emoji: '📧', defaultCategoryId: 'cat_email-services' },
  { pattern: /\boutlook\b/i, name: 'Outlook', emoji: '📧', defaultCategoryId: 'cat_email-services' },
  { pattern: /\bxero\s*ai\b/i, name: 'XERO AI', emoji: '👑', defaultCategoryId: 'cat_xero-exclusive' },
  { pattern: /\bxero\s*mail\b/i, name: 'XERO Mail', emoji: '👑', defaultCategoryId: 'cat_xero-exclusive' },
  { pattern: /\bxero\s*cloud\b/i, name: 'XERO Cloud', emoji: '👑', defaultCategoryId: 'cat_xero-exclusive' },
  { pattern: /\bxero\s*vps\b/i, name: 'XERO VPS', emoji: '👑', defaultCategoryId: 'cat_xero-exclusive' },
  { pattern: /\bxero\s*api\b/i, name: 'XERO API Access', emoji: '👑', defaultCategoryId: 'cat_xero-exclusive' },
];

export function makeCompactFamilyKey(rawName: string): string {
  const cleaned = String(rawName || 'product')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = cleaned || 'family';
  if (base.length <= 22) return base;
  const hash = crypto.createHash('sha256').update(String(rawName), 'utf8').digest('hex').slice(0, 6);
  return `${base.slice(0, 15)}_${hash}`;
}

export function inferV3CategoryId(name: string, description = ''): string {
  const text = `${name} ${description}`.toLowerCase();
  if (/\bxero\s+(ai|mail|cloud|vps|premium|api|exclusive)\b/i.test(text)) {
    return 'cat_xero-exclusive';
  }
  if (/\b(vpn|nord|expressvpn|surfshark|ipvanish|cyberghost|proton\s*vpn|mullvad|antivirus|kaspersky|malwarebytes)\b/i.test(text)) {
    return 'cat_vpn-security';
  }
  if (/\b(gmail|outlook|hotmail|protonmail|zoho\s*mail|google\s*workspace|smtp|email\s*account|edu\s*mail)\b/i.test(text)) {
    return 'cat_email-services';
  }
  if (/\b(instagram|tiktok|telegram|twitter|x\.com|facebook|followers|likes|views|social\s*media|discord\s*nitro)\b/i.test(text)) {
    return 'cat_social-media';
  }
  if (/\b(netflix|spotify|youtube|disney|prime\s*video|amazon\s*prime|hulu|crunchyroll|apple\s*tv|deezer|tidal|iptv)\b/i.test(text)) {
    return 'cat_streaming';
  }
  if (/\b(canva|capcut|adobe|figma|freepik|envato|midjourney|photoshop|illustrator|premiere|after\s*effects|shutterstock)\b/i.test(text)) {
    return 'cat_design';
  }
  if (/\b(course|udemy|coursera|duolingo|skillshare|masterclass|edX|tutorial|academy|education|learning)\b/i.test(text)) {
    return 'cat_courses';
  }
  if (/\b(notion|grammarly|office|microsoft\s*365|windows|linkedin|replit|miro|slack|zoom|trello|github|jetbrains)\b/i.test(text)) {
    return 'cat_productivity';
  }
  if (/\b(muse|chatgpt|gpt|claude|gemini|openai|anthropic|perplexity|elevenlabs|cursor|grok|ai\b|bot\b|tokens)\b/i.test(text)) {
    return 'cat_ai-tools';
  }
  return 'cat_ai-tools';
}

export class CatalogFamilyService {
  private memSnapshot: { ver: string; expiresAt: number; data: FamilyIndexSnapshot } | null = null;

  public invalidateMemorySnapshot(): void {
    this.memSnapshot = null;
  }

  private expandPlanLabel(rawPlan: string, duration: string): string {
    let cleaned = String(rawPlan || '')
      .replace(/^[-–—:|/•\s]+|[-–—:|/•\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleaned) {
      return duration || 'Standard Plan';
    }

    // Expand compact shorthand like 1B -> 1 Billion Tokens, 1M -> 1 Month
    const tokenMatch = cleaned.match(/^(\d+(?:\.\d+)?)\s*B(?:\s+Tokens?)?$/i);
    if (tokenMatch) {
      return `${tokenMatch[1]} Billion Tokens`;
    }
    const millionMatch = cleaned.match(/^(\d+(?:\.\d+)?)\s*M\s+Tokens?$/i);
    if (millionMatch) {
      return `${millionMatch[1]} Million Tokens`;
    }
    const monthMatch = cleaned.match(/^(\d+)\s*M(?:o|onth|onths)?$/i);
    if (monthMatch) {
      const n = Number(monthMatch[1]);
      return `${n} ${n === 1 ? 'Month' : 'Months'}`;
    }
    const yearMatch = cleaned.match(/^(\d+)\s*Y(?:r|ear|ears)?$/i);
    if (yearMatch) {
      const n = Number(yearMatch[1]);
      return `${n} ${n === 1 ? 'Year' : 'Years'}`;
    }

    // Expand inline "1B" / "30B" inside longer plan label if unambiguous
    cleaned = cleaned.replace(/\b(\d+(?:\.\d+)?)B\b/g, '$1 Billion Tokens');
    return cleaned;
  }

  private computePlanSortWeight(planLabel: string, sellingPrice: string, explicitSort?: number | null): number {
    if (explicitSort !== undefined && explicitSort !== null && Number.isFinite(Number(explicitSort))) {
      return Number(explicitSort);
    }

    const lower = planLabel.toLowerCase();

    // 1. Token volume sort (e.g. 500M, 1B, 2B, 5B, 10B, 30B)
    const tokB = lower.match(/(\d+(?:\.\d+)?)\s*(?:billion|b\b)/);
    if (tokB) {
      return 100 + Math.round(parseFloat(tokB[1]) * 100);
    }
    const tokM = lower.match(/(\d+(?:\.\d+)?)\s*(?:million|m\s*tokens)/);
    if (tokM) {
      return 10 + Math.round(parseFloat(tokM[1]) * 0.1);
    }

    // 2. Duration sort
    const days = lower.match(/(\d+)\s*day/);
    if (days) return 1000 + parseInt(days[1], 10);
    const months = lower.match(/(\d+)\s*month/);
    if (months) return 1000 + parseInt(months[1], 10) * 30;
    const years = lower.match(/(\d+)\s*year/);
    if (years) return 1000 + parseInt(years[1], 10) * 365;
    if (lower.includes('lifetime')) return 99999;

    // 3. Tier keywords + price tiebreak
    let tierScore = 5000;
    if (/\b(trial|starter|basic|mini)\b/.test(lower)) tierScore = 2000;
    else if (/\b(plus|standard|personal|individual)\b/.test(lower)) tierScore = 3000;
    else if (/\b(pro|creator|premium)\b/.test(lower)) tierScore = 4000;
    else if (/\b(team|max|ultra|business)\b/.test(lower)) tierScore = 6000;
    else if (/\b(enterprise|vip|unlimited|private)\b/.test(lower)) tierScore = 7000;

    const priceCents = Math.round((parseFloat(sellingPrice || '0') || 0) * 100);
    return tierScore + Math.min(999, Math.floor(priceCents / 10));
  }

  private assignTierBadge(idx: number, total: number, explicitBadge?: string | null): string {
    if (explicitBadge && explicitBadge.trim()) return explicitBadge.trim();
    if (total <= 1) return '📦';
    if (total === 2) return idx === 0 ? '🥈' : '🥇';
    if (total === 3) return idx === 0 ? '🥉' : idx === 1 ? '🥈' : '🥇';
    if (total === 4) return idx === 0 ? '🥉' : idx === 1 ? '🥈' : idx === 2 ? '🥇' : '💎';
    if (idx === 0) return '🥉';
    if (idx === 1) return '🥈';
    if (idx === 2) return '🥇';
    if (idx === 3) return '💎';
    return '👑';
  }

  private deriveFamilyIdentity(
    item: ProductCatalogItem,
    overrideRow: {
      familyId?: string | null;
      familyName?: string | null;
      familyIcon?: string | null;
      familyCategoryId?: string | null;
      planLabel?: string | null;
      tierBadge?: string | null;
      planSortOrder?: number | null;
    } | undefined
  ): {
    familyKey: string;
    familyName: string;
    iconEmoji: string;
    planLabel: string;
    sortWeight: number;
    explicitBadge?: string | null;
    preferredCatId?: string | null;
  } {
    if (overrideRow?.familyId && overrideRow?.familyName) {
      const fk = makeCompactFamilyKey(overrideRow.familyId);
      const suffix = item.name.toLowerCase().startsWith(overrideRow.familyName.toLowerCase())
        ? item.name.slice(overrideRow.familyName.length)
        : item.name;
      const planLabel = overrideRow.planLabel
        ? overrideRow.planLabel.trim()
        : this.expandPlanLabel(suffix, item.duration);
      const sortWeight = this.computePlanSortWeight(planLabel, item.sellingPrice, overrideRow.planSortOrder);
      return {
        familyKey: fk,
        familyName: overrideRow.familyName,
        iconEmoji: overrideRow.familyIcon || '📦',
        planLabel,
        sortWeight,
        explicitBadge: overrideRow.tierBadge,
        preferredCatId: overrideRow.familyCategoryId,
      };
    }

    const name = String(item.name || '').trim();
    for (const rule of KNOWN_BRAND_RULES) {
      if (rule.pattern.test(name)) {
        const stripped = name.replace(rule.pattern, ' ').trim();
        const planLabel = overrideRow?.planLabel
          ? overrideRow.planLabel.trim()
          : this.expandPlanLabel(stripped, item.duration);
        const sortWeight = this.computePlanSortWeight(planLabel, item.sellingPrice, overrideRow?.planSortOrder);
        return {
          familyKey: makeCompactFamilyKey(rule.name),
          familyName: rule.name,
          iconEmoji: rule.emoji,
          planLabel,
          sortWeight,
          explicitBadge: overrideRow?.tierBadge,
          preferredCatId: rule.defaultCategoryId,
        };
      }
    }

    // Algorithmic normalizer for arbitrary/unknown brands:
    // Strip trailing durations, token volumes, tier suffixes, and parentheticals to group variants cleanly
    let baseName = name
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[-–—:|/]+.*$/, '')
      .replace(/\b(\d+(?:\.\d+)?\s*(?:billion|million|[bmy])\s*(?:tokens?)?|lifetime|monthly|yearly|annual|1\s*month|3\s*months?|6\s*months?|12\s*months?|1\s*year)\b/gi, '')
      .replace(/\b(private|shared|personal|individual|family|team|enterprise|basic|starter|pro|plus|max|ultra|premium|vip|account|subscription|license|key|invite|slot)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Keep at least first 2 words if aggressive stripping emptied it
    if (!baseName || baseName.length < 2) {
      const words = name.split(/\s+/).filter(Boolean);
      baseName = words.slice(0, Math.min(2, words.length)).join(' ') || name || 'Digital Service';
    }

    const tail = name.toLowerCase().startsWith(baseName.toLowerCase())
      ? name.slice(baseName.length)
      : '';
    const planLabel = overrideRow?.planLabel
      ? overrideRow.planLabel.trim()
      : this.expandPlanLabel(tail, item.duration);
    const sortWeight = this.computePlanSortWeight(planLabel, item.sellingPrice, overrideRow?.planSortOrder);

    return {
      familyKey: makeCompactFamilyKey(baseName),
      familyName: baseName,
      iconEmoji: '📦',
      planLabel,
      sortWeight,
      explicitBadge: overrideRow?.tierBadge,
    };
  }

  private async getCurrentCatalogVersion(): Promise<string> {
    try {
      const v = await redis.getHot('catalog:ver', 4000);
      return v || '1';
    } catch {
      return '1';
    }
  }

  /**
   * Build or return cached Family Catalog Index (<2ms warm, <50ms cold).
   * Strictly customer-safe DTOs with zero supplier metadata.
   */
  public async getFamilyIndex(): Promise<FamilyIndexSnapshot> {
    const ver = await this.getCurrentCatalogVersion();
    const now = Date.now();
    if (this.memSnapshot && this.memSnapshot.ver === ver && this.memSnapshot.expiresAt > now) {
      return this.memSnapshot.data;
    }

    const redisKey = `v3:fam_idx:v${ver}`;
    try {
      const cached = await redis.getHot(redisKey, 4000);
      if (cached) {
        const parsed = JSON.parse(cached) as FamilyIndexSnapshot;
        this.memSnapshot = { ver, expiresAt: now + 15_000, data: parsed };
        return parsed;
      }
    } catch {
      // Cache miss
    }

    const [catalogItems, visibleCategories, overrideRows] = await Promise.all([
      pricingService.getAllActiveCatalogItems(),
      pricingService.getCategories(true),
      db.query<any>(
        `SELECT po.product_id as "productId",
                po.family_id as "familyId",
                po.plan_label as "planLabel",
                po.tier_badge as "tierBadge",
                po.plan_sort_order as "planSortOrder",
                pf.name as "familyName",
                pf.icon_emoji as "familyIcon",
                pf.category_id as "familyCategoryId"
         FROM product_overrides po
         LEFT JOIN product_families pf ON po.family_id = pf.id`
      ).catch(() => ({ rows: [] as any[] })),
    ]);

    const visibleCategoryMap = new Map(visibleCategories.map(c => [c.id, c]));
    const overrideMap = new Map<string, any>(overrideRows.rows.map(r => [r.productId, r]));

    interface TempBucket {
      familyKey: string;
      familyName: string;
      iconEmoji: string;
      categoryId: string;
      categorySlug: string;
      categoryName: string;
      isFeatured: boolean;
      plans: Array<PublicPlanDTO & { explicitBadge?: string | null }>;
    }

    const buckets = new Map<string, TempBucket>();

    for (const item of catalogItems) {
      const ov = overrideMap.get(item.id);
      const fam = this.deriveFamilyIdentity(item, ov);

      // Resolve V3 visible category cleanly
      let resolvedCatId = item.category?.id || '';
      if (!visibleCategoryMap.has(resolvedCatId)) {
        const inferred =
          (fam.preferredCatId && visibleCategoryMap.has(fam.preferredCatId) ? fam.preferredCatId : null) ||
          inferV3CategoryId(item.name, item.description);
        resolvedCatId = visibleCategoryMap.has(inferred) ? inferred : 'cat_ai-tools';
      }
      const catMeta = visibleCategoryMap.get(resolvedCatId) || {
        id: resolvedCatId || 'cat_ai-tools',
        slug: 'ai-tools',
        name: '🧠 AI & Bots',
      };

      let bucket = buckets.get(fam.familyKey);
      if (!bucket) {
        bucket = {
          familyKey: fam.familyKey,
          familyName: fam.familyName,
          iconEmoji: fam.iconEmoji,
          categoryId: catMeta.id,
          categorySlug: catMeta.slug,
          categoryName: catMeta.name,
          isFeatured: item.isFeatured,
          plans: [],
        };
        buckets.set(fam.familyKey, bucket);
      } else {
        if (item.isFeatured) bucket.isFeatured = true;
      }

      bucket.plans.push({
        id: item.id,
        name: item.name,
        planLabel: fam.planLabel,
        tierBadge: fam.explicitBadge || '📦',
        description: item.description,
        categoryId: bucket.categoryId,
        categoryName: bucket.categoryName,
        sellingPrice: item.sellingPrice,
        stock: item.stock,
        isUnlimited: item.isUnlimited,
        requiresEmail: item.requiresEmail,
        duration: item.duration,
        warrantySummary: item.warrantySummary,
        isFeatured: item.isFeatured,
        isAvailable: item.isAvailable,
        sortWeight: fam.sortWeight,
        explicitBadge: fam.explicitBadge,
      });
    }

    const families: ProductFamilyDTO[] = [];
    const categoryFamilyCounts: Record<string, number> = {};
    const categoryPlanCounts: Record<string, number> = {};
    let totalPlans = 0;

    for (const b of buckets.values()) {
      b.plans.sort((a, c) => {
        if (a.sortWeight !== c.sortWeight) return a.sortWeight - c.sortWeight;
        const pa = parseFloat(a.sellingPrice || '0');
        const pc = parseFloat(c.sellingPrice || '0');
        if (pa !== pc) return pa - pc;
        return a.name.localeCompare(c.name);
      });

      const totalPlansInFam = b.plans.length;
      const sanitizedPlans: PublicPlanDTO[] = b.plans.map((p, idx) => {
        const badge = this.assignTierBadge(idx, totalPlansInFam, p.explicitBadge);
        const { explicitBadge: _drop, ...cleanPlan } = p;
        return {
          ...cleanPlan,
          tierBadge: badge,
        };
      });

      const prices = sanitizedPlans.map(p => parseFloat(p.sellingPrice || '0')).filter(n => Number.isFinite(n));
      const minPrice = (prices.length > 0 ? Math.min(...prices) : 0).toFixed(2);
      const maxPrice = (prices.length > 0 ? Math.max(...prices) : 0).toFixed(2);
      const inStockCount = sanitizedPlans.filter(p => p.isUnlimited || p.stock > 0).length;

      const searchText = [
        b.familyKey,
        b.familyName,
        b.categoryName,
        b.categorySlug,
        ...sanitizedPlans.map(p => `${p.id} ${p.name} ${p.planLabel} ${p.description.slice(0, 140)}`),
      ]
        .join(' ')
        .toLowerCase();

      families.push({
        familyKey: b.familyKey,
        familyName: b.familyName,
        iconEmoji: b.iconEmoji,
        categoryId: b.categoryId,
        categorySlug: b.categorySlug,
        categoryName: b.categoryName,
        planCount: sanitizedPlans.length,
        minPrice,
        maxPrice,
        inStockCount,
        isFeatured: b.isFeatured,
        plans: sanitizedPlans,
        searchText,
      });

      categoryFamilyCounts[b.categoryId] = (categoryFamilyCounts[b.categoryId] || 0) + 1;
      categoryPlanCounts[b.categoryId] = (categoryPlanCounts[b.categoryId] || 0) + sanitizedPlans.length;
      totalPlans += sanitizedPlans.length;
    }

    families.sort((a, b) => {
      if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
      if (a.planCount !== b.planCount) return b.planCount - a.planCount;
      return a.familyName.localeCompare(b.familyName);
    });

    const snapshot: FamilyIndexSnapshot = {
      version: ver,
      families,
      categoryFamilyCounts,
      categoryPlanCounts,
      totalFamilies: families.length,
      totalPlans,
    };

    this.memSnapshot = { ver, expiresAt: now + 15_000, data: snapshot };
    await redis.set(redisKey, JSON.stringify(snapshot), 60).catch(() => {});
    return snapshot;
  }

  public async warmCache(): Promise<void> {
    await this.getFamilyIndex();
  }

  public async getCategoryFamilyCounts(): Promise<{
    counts: Record<string, number>;
    planCounts: Record<string, number>;
    totalFamilies: number;
    totalPlans: number;
  }> {
    const idx = await this.getFamilyIndex();
    return {
      counts: idx.categoryFamilyCounts,
      planCounts: idx.categoryPlanCounts,
      totalFamilies: idx.totalFamilies,
      totalPlans: idx.totalPlans,
    };
  }

  public async listFamilies(params: {
    categoryId?: string;
    featuredOnly?: boolean;
    page?: number;
    pageSize?: number;
  } = {}): Promise<{ families: ProductFamilyDTO[]; total: number; totalPages: number }> {
    const idx = await this.getFamilyIndex();
    const page = Math.max(1, params.page || 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize || 6));

    let filtered = idx.families;
    if (params.categoryId && params.categoryId !== 'all') {
      const catFilter = params.categoryId.trim().toLowerCase();
      filtered = filtered.filter(
        f => f.categoryId.toLowerCase() === catFilter || f.categorySlug.toLowerCase() === catFilter
      );
    }
    if (params.featuredOnly) {
      filtered = filtered.filter(f => f.isFeatured);
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    return {
      families: filtered.slice(offset, offset + pageSize),
      total,
      totalPages,
    };
  }

  public async getFamilyByKey(familyKey: string): Promise<ProductFamilyDTO | null> {
    const idx = await this.getFamilyIndex();
    const norm = String(familyKey || '').trim().toLowerCase();
    return idx.families.find(f => f.familyKey === norm || makeCompactFamilyKey(f.familyName) === norm) || null;
  }

  /**
   * Ultra-fast Universal Family Search (Phase 3):
   * Matches across family name, plans, category, and compact normalized aliases; returns Product Families first.
   */
  public async searchFamilies(
    query: string,
    page = 1,
    pageSize = 6,
    categoryId?: string
  ): Promise<{ families: ProductFamilyDTO[]; total: number; totalPages: number; query: string }> {
    const cleanQuery = String(query || '').trim();
    const idx = await this.getFamilyIndex();
    if (!cleanQuery) {
      const base = await this.listFamilies({ categoryId, page, pageSize });
      return { ...base, query: '' };
    }

    const qLower = cleanQuery.toLowerCase();
    const tokens = qLower.split(/[\s\-_./]+/).filter(Boolean);
    const compactQuery = qLower.replace(/[^a-z0-9]+/g, '');
    const catFilter = categoryId && categoryId !== 'all' ? categoryId.trim().toLowerCase() : undefined;
    const scored: Array<{ fam: ProductFamilyDTO; score: number }> = [];

    for (const fam of idx.families) {
      if (catFilter && fam.categoryId.toLowerCase() !== catFilter && fam.categorySlug.toLowerCase() !== catFilter) {
        continue;
      }
      const tokenMatch = tokens.length > 0 && tokens.every(tok => fam.searchText.includes(tok));
      const compactMatch =
        !tokenMatch &&
        compactQuery.length >= 2 &&
        fam.searchText.replace(/[^a-z0-9]+/g, '').includes(compactQuery);
      if (!tokenMatch && !compactMatch) continue;

      const nameLower = fam.familyName.toLowerCase();
      const nameCompact = nameLower.replace(/[^a-z0-9]+/g, '');
      let score = 0;
      if (nameLower === qLower || (compactQuery.length >= 2 && nameCompact === compactQuery)) score += 100;
      else if (nameLower.startsWith(qLower) || (compactQuery.length >= 2 && nameCompact.startsWith(compactQuery))) score += 60;
      else if ((tokens.length > 0 && tokens.every(tok => nameLower.includes(tok))) || (compactQuery.length >= 2 && nameCompact.includes(compactQuery))) score += 40;
      else score += 10;
      if (fam.isFeatured) score += 5;

      scored.push({ fam, score });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.fam.planCount - a.fam.planCount;
    });

    const total = scored.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const offset = (safePage - 1) * pageSize;

    return {
      families: scored.slice(offset, offset + pageSize).map(s => s.fam),
      total,
      totalPages,
      query: cleanQuery,
    };
  }

  public async getPublicPlanById(productId: string): Promise<PublicPlanDTO | null> {
    const idx = await this.getFamilyIndex();
    for (const fam of idx.families) {
      const plan = fam.plans.find(p => p.id === productId);
      if (plan) return plan;
    }
    const item = await pricingService.getCatalogItemById(productId);
    if (!item || !item.isAvailable || item.isHidden || item.hasActiveSupplier === false) return null;
    const fam = this.deriveFamilyIdentity(item, undefined);
    return {
      id: item.id,
      name: item.name,
      planLabel: fam.planLabel,
      tierBadge: '📦',
      description: item.description,
      categoryId: item.category.id,
      categoryName: item.category.name,
      sellingPrice: item.sellingPrice,
      stock: item.stock,
      isUnlimited: item.isUnlimited,
      requiresEmail: item.requiresEmail,
      duration: item.duration,
      warrantySummary: item.warrantySummary,
      isFeatured: item.isFeatured,
      isAvailable: item.isAvailable,
      sortWeight: fam.sortWeight,
    };
  }

  // ===========================================================================
  // ADMIN MANAGEMENT HELPERS (Categories, Families, Custom/XERO Services & Plans)
  // ===========================================================================

  public async createCategory(params: {
    name: string;
    slug?: string;
    adminId: string;
  }): Promise<{ id: string; slug: string; name: string }> {
    const cleanName = String(params.name || '').trim();
    if (!cleanName || cleanName.length > 64) {
      throw new Error('Category name must be 1 to 64 characters.');
    }

    const baseSlug = (params.slug || cleanName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || `cat-${Date.now().toString(36)}`;
    const id = `cat_${baseSlug}`;

    const maxRes = await db.queryRow<{ maxOrder: number }>(
      'SELECT COALESCE(MAX(display_order), 10) as "maxOrder" FROM product_categories WHERE display_order < 90'
    );
    const nextOrder = Number(maxRes?.maxOrder || 9) + 1;

    await db.query(
      `INSERT INTO product_categories (id, slug, name, display_order, is_visible, created_at, updated_at)
       VALUES ($1, $2, $3, $4, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT (slug) DO UPDATE SET
         name = EXCLUDED.name,
         is_visible = TRUE,
         updated_at = CURRENT_TIMESTAMP`,
      [id, baseSlug, cleanName, nextOrder]
    );

    await db.query(
      `INSERT INTO admin_audit_logs (id, admin_id, action, target_entity, target_id, details)
       VALUES ($1, $2, 'ADMIN_CREATE_CATEGORY', 'product_categories', $3, $4)`,
      [`aud_cat_${Date.now()}`, params.adminId, id, JSON.stringify({ name: cleanName, slug: baseSlug })]
    ).catch(() => {});

    this.invalidateMemorySnapshot();
    await pricingService.invalidateCategoryCache();
    await pricingService.invalidateCatalogCaches();

    // Phase 6: Non-blocking channel announcement
    void channelAnnouncerService.announce(
      {
        type: 'NEW_CATEGORY',
        title: cleanName,
        instantDelivery: false,
      },
      params.adminId
    ).catch(() => {});

    return { id, slug: baseSlug, name: cleanName };
  }

  public async ensureProductFamily(params: {
    name: string;
    categoryId: string;
    description?: string;
    iconEmoji?: string;
  }): Promise<{ id: string; slug: string; name: string }> {
    const cleanName = String(params.name || '').trim().slice(0, 120);
    const famSlug = makeCompactFamilyKey(cleanName);
    const id = famSlug;

    await db.query(
      `INSERT INTO product_families (id, name, slug, category_id, description, icon_emoji, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         category_id = COALESCE(EXCLUDED.category_id, product_families.category_id),
         updated_at = CURRENT_TIMESTAMP`,
      [id, cleanName, famSlug, params.categoryId, params.description || null, params.iconEmoji || '📦']
    );

    return { id, slug: famSlug, name: cleanName };
  }

  public async createCustomProductOrPlan(params: {
    name: string;
    priceUsdt: string | number;
    categoryId?: string;
    familyName?: string;
    planLabel?: string;
    tierBadge?: string;
    duration?: string;
    description?: string;
    stock?: number;
    isUnlimited?: boolean;
    requiresEmail?: boolean;
    isFeatured?: boolean;
    isNewPlan?: boolean;
    adminId: string;
  }): Promise<{ productId: string; familyId?: string; categoryId: string; sellingPrice: string }> {
    const cleanName = String(params.name || '').trim();
    if (!cleanName || cleanName.length > 160) {
      throw new Error('Product name must be 1 to 160 characters.');
    }

    const priceDec = new Decimal(params.priceUsdt);
    if (priceDec.isNaN() || priceDec.lessThanOrEqualTo(0)) {
      throw new Error('Price must be greater than 0 USDT.');
    }

    const catId = params.categoryId || inferV3CategoryId(cleanName, params.description || '');
    const catRow = await db.queryRow<{ name: string }>('SELECT name FROM product_categories WHERE id = $1', [catId]);
    const categoryName = catRow?.name || '👑 XERO Exclusive';

    const randSuffix = `${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
    const productId = `sp_xero_${randSuffix}`;
    const supProdId = `xero_svc_${randSuffix}`;
    const isUnlimited = params.isUnlimited !== false && (params.stock === undefined || params.stock <= 0);
    const stock = isUnlimited ? 999 : Math.max(0, Number(params.stock || 0));

    let familyId: string | undefined;
    if (params.familyName && params.familyName.trim()) {
      const fam = await this.ensureProductFamily({
        name: params.familyName.trim(),
        categoryId: catId,
        iconEmoji: catId === 'cat_xero-exclusive' ? '👑' : '📦',
      });
      familyId = fam.id;
    }

    await db.query(
      `INSERT INTO supplier_products (
        id, supplier, supplier_product_id, original_name, original_description,
        latest_cost, latest_stock, is_unlimited, requires_email, supplier_type,
        is_available, duration, warranty_summary, raw_payload, last_synced_at, created_at, updated_at
      ) VALUES ($1, 'aitoolshop', $2, $3, $4, $5, $6, $7, $8, 'custom', TRUE, $9, 'Full duration XERO warranty', $10, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        productId,
        supProdId,
        cleanName,
        params.description || `${cleanName} — Instant access from Master XERO.`,
        priceDec.times('0.5').toFixed(4),
        stock,
        isUnlimited,
        Boolean(params.requiresEmail),
        params.duration || '1 Month',
        JSON.stringify({ xeroManaged: true, createdBy: params.adminId }),
      ]
    );

    await db.query(
      `INSERT INTO product_overrides (
        product_id, display_name_override, description_override, category_id,
        fixed_retail_price, is_hidden, is_featured, family_id, plan_label, tier_badge,
        created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, FALSE, $6, $7, $8, $9, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [
        productId,
        cleanName,
        params.description || null,
        catId,
        priceDec.toFixed(4),
        Boolean(params.isFeatured),
        familyId || null,
        params.planLabel || null,
        params.tierBadge || null,
      ]
    );

    await db.query(
      `INSERT INTO admin_audit_logs (id, admin_id, action, target_entity, target_id, details)
       VALUES ($1, $2, 'ADMIN_CREATE_PRODUCT', 'supplier_products', $3, $4)`,
      [
        `aud_pr_${Date.now()}`,
        params.adminId,
        productId,
        JSON.stringify({ name: cleanName, categoryId: catId, familyId, priceUsdt: priceDec.toFixed(2) }),
      ]
    ).catch(() => {});

    this.invalidateMemorySnapshot();
    await pricingService.invalidateCatalogCaches(productId);
    void this.warmCache().catch(() => {});

    const eventType =
      catId === 'cat_xero-exclusive'
        ? 'XERO_SERVICE'
        : params.isNewPlan
          ? 'NEW_PLAN'
          : 'NEW_PRODUCT';

    void channelAnnouncerService.announce(
      {
        type: eventType,
        title: cleanName,
        categoryName,
        familyName: params.familyName?.trim() || undefined,
        priceUsdt: priceDec.toFixed(2),
        productId,
        instantDelivery: !params.requiresEmail,
      },
      params.adminId
    ).catch(err => {
      logger.warn('Channel announcement after product creation skipped/failed', { error: err?.message });
    });

    return {
      productId,
      familyId,
      categoryId: catId,
      sellingPrice: priceDec.toFixed(2),
    };
  }
}

export const catalogFamilyService = new CatalogFamilyService();
