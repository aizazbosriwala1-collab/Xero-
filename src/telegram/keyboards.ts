import {
  TelegramInlineKeyboardButton,
  TelegramInlineKeyboardMarkup,
  TelegramReplyKeyboardMarkup,
} from './types.js';
import { ButtonBuilder } from './buttonBuilder.js';
import { SupportedLanguage, t } from '../services/i18n.js';
import { uiConfigService, UISection, UISettingRecord } from '../services/uiConfig.js';
import { config } from '../config/env.js';
import { menuCache } from './menuCache.js';
import { perfTracker } from '../services/perfTracker.js';

function filterNonEmptyRows(rows: TelegramInlineKeyboardButton[][]): TelegramInlineKeyboardButton[][] {
  return rows.filter(r => r.length > 0);
}

/**
 * Customer Persistent 2-Button Bottom Quick-Action Bar: [ ➕ DEPOSIT ] [ 🎧 SUPPORT ]
 */
export function getCustomerMainReplyKeyboard(lang: SupportedLanguage = 'en'): TelegramReplyKeyboardMarkup {
  const placeholder = (uiConfigService.getText('msg.input_placeholder', lang) || t('input_placeholder', lang))
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 64);

  return {
    keyboard: [
      [
        ButtonBuilder.buildReplyButton({ settingKey: 'btn.reply.deposit', lang }),
        ButtonBuilder.buildReplyButton({ settingKey: 'btn.reply.support', lang }),
      ],
    ],
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: placeholder || undefined,
  };
}

/**
 * Customer Main Inline Keyboard Menu — Minimal Apple-style 5-button layout
 */
export function getCustomerMainInlineKeyboard(
  isAdmin = false,
  lang: SupportedLanguage = 'en'
): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = `main_inline:${lang}:${isAdmin ? '1' : '0'}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    const rows: TelegramInlineKeyboardButton[][] = [
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ settingKey: 'btn.menu.products', lang, callbackData: 'm:prod' }),
        ButtonBuilder.buildButton({ settingKey: 'btn.menu.free_stuff', lang, callbackData: 'm:free' }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ settingKey: 'btn.menu.wallet', lang, callbackData: 'm:wall' }),
        ButtonBuilder.buildButton({ settingKey: 'btn.menu.orders', lang, callbackData: 'm:ord' }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ settingKey: 'btn.menu.support', lang, callbackData: 'm:supp' }),
        ButtonBuilder.buildButton({ text: lang === 'ur' ? 'ڈیولپر API' : 'Developer API', fallbackEmoji: '🔑', style: 'primary', callbackData: 'm:api', forceVisible: true }),
      ]),
    ];

    if (isAdmin) {
      rows.push(
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.menu.admin', lang, callbackData: 'adm:main', forceVisible: true }),
        ])
      );
    }

    return menuCache.set(cacheKey, { inline_keyboard: filterNonEmptyRows(rows) });
  });
}

/**
 * Back and Home navigation buttons
 */
export function getBackHomeKeyboard(
  backCallback = 'm:home',
  lang: SupportedLanguage = 'en'
): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = `back_home:${backCallback}:${lang}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;
    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([ButtonBuilder.buildNavigationRow(backCallback, lang)]),
    });
  });
}

/**
 * Stale Menu Recovery Keyboard
 */
export function getStaleMenuKeyboard(lang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = `stale_menu:${lang}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;
    return menuCache.set(cacheKey, {
      inline_keyboard: [
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({
            text: lang === 'ur' ? 'نیا مینو کھولیں' : 'OPEN NEW MENU',
            fallbackEmoji: '🔄',
            style: 'primary',
            callbackData: 'm:home',
            forceVisible: true,
          }),
        ]),
      ],
    });
  });
}

/**
 * Required Channel Membership Gate Keyboard
 */
export function getRequiredChannelsGateKeyboard(
  channels: Array<{ id: string; title: string; inviteUrl: string }>,
  lang: SupportedLanguage = 'en'
): TelegramInlineKeyboardMarkup {
  const rows: TelegramInlineKeyboardButton[][] = [];
  for (const ch of channels) {
    rows.push([
      {
        text: `📢 ${lang === 'ur' ? 'جوائن کریں' : 'Join'} ${ch.title}`.slice(0, 48),
        url: ch.inviteUrl,
      },
    ]);
  }
  rows.push(
    ButtonBuilder.buildActionRow([
      ButtonBuilder.buildButton({
        text: lang === 'ur' ? 'ممبرشپ کی تصدیق کریں' : 'Verify Membership',
        fallbackEmoji: '✅',
        style: 'success',
        callbackData: 'ch:verify',
        forceVisible: true,
      }),
    ])
  );
  return { inline_keyboard: filterNonEmptyRows(rows) };
}

/**
 * Product Categories Keyboard — Clean max 2-column grid with lightweight breathing room
 */
export function getCategoryKeyboard(
  categories: Array<{ id: string; name: string }>,
  lang: SupportedLanguage = 'en',
  catPage = 1,
  counts?: Record<string, number>
): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const countSig = counts
      ? Object.keys(counts)
          .sort()
          .map(k => `${k}:${counts[k]}`)
          .join(',')
      : '';
    const catSig = categories.map(c => `${c.id}:${c.name}`).join('|');
    const cacheKey = `shop_cat:${lang}:${catPage}:${catSig}:${countSig}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    const pageSize = 10;
    const totalPages = Math.max(1, Math.ceil(categories.length / pageSize));
    const safePage = Math.min(Math.max(1, catPage), totalPages);
    const start = (safePage - 1) * pageSize;
    const pageCategories = categories.slice(start, start + pageSize);

    const catButtons = pageCategories.map(cat => {
      const countVal = counts && counts[cat.id] !== undefined ? counts[cat.id] : undefined;
      const suffix = countVal !== undefined && countVal > 0 ? ` (${countVal})` : '';
      const customSettingKey = `btn.cat.${cat.id}`;
      const custom = uiConfigService.getCachedSetting(customSettingKey, lang);
      if (custom) {
        return ButtonBuilder.buildButton({
          settingKey: customSettingKey,
          lang,
          suffix,
          callbackData: `cat:${cat.id}:1`,
        });
      }
      return ButtonBuilder.buildButton({
        text: `${cat.name}${suffix}`,
        style: 'primary',
        callbackData: `cat:${cat.id}:1`,
      });
    });

    const rows: TelegramInlineKeyboardButton[][] = ButtonBuilder.buildGrid(catButtons, 2);

    if (totalPages > 1) {
      rows.push(
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({
            settingKey: 'btn.nav.prev',
            lang,
            callbackData: safePage > 1 ? `catp:${safePage - 1}` : 'noop',
            disabled: safePage <= 1,
            forceVisible: true,
          }),
          ButtonBuilder.buildButton({
            text: `${safePage} / ${totalPages}`,
            style: 'default',
            callbackData: 'noop',
            forceVisible: true,
          }),
          ButtonBuilder.buildButton({
            settingKey: 'btn.nav.next',
            lang,
            callbackData: safePage < totalPages ? `catp:${safePage + 1}` : 'noop',
            disabled: safePage >= totalPages,
            forceVisible: true,
          }),
        ])
      );
    }

    rows.push(
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ settingKey: 'btn.cat.all', lang, callbackData: 'cat:all:1' }),
        ButtonBuilder.buildButton({ settingKey: 'btn.cat.search', lang, callbackData: 'm:srch' }),
      ])
    );

    rows.push(
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ settingKey: 'btn.nav.home', lang, callbackData: 'm:home', forceVisible: true }),
      ])
    );

    return menuCache.set(cacheKey, { inline_keyboard: filterNonEmptyRows(rows) });
  });
}

/**
 * Product List Inline Buttons (Product items with selling price, pagination, back/home)
 */
export function getProductListKeyboard(params: {
  products: Array<{ id: string; name: string; sellingPrice: string }>;
  page: number;
  totalPages: number;
  catId: string;
  lang?: SupportedLanguage;
  paginationPrefix?: 'cat' | 'feat' | 'srch';
}): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
  const { products, page, totalPages, catId, lang = 'en', paginationPrefix = 'cat' } = params;
  const rows: TelegramInlineKeyboardButton[][] = [];
  const safeTotal = Math.max(1, totalPages);

  for (const p of products) {
    const label = `${p.name} — ${p.sellingPrice} USDT`;
    rows.push(
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          text: label,
          style: 'default',
          callbackData: `p:${p.id}:${catId}:${page}`,
          forceVisible: true,
        }),
      ])
    );
  }

  const prevCb =
    page > 1
      ? paginationPrefix === 'cat'
        ? `cat:${catId}:${page - 1}`
        : `${paginationPrefix}:${page - 1}`
      : 'noop';
  const nextCb =
    page < safeTotal
      ? paginationPrefix === 'cat'
        ? `cat:${catId}:${page + 1}`
        : `${paginationPrefix}:${page + 1}`
      : 'noop';

  rows.push(
    ButtonBuilder.buildActionRow([
      ButtonBuilder.buildButton({
        settingKey: 'btn.nav.prev',
        lang,
        callbackData: prevCb,
        disabled: page <= 1,
        forceVisible: true,
      }),
      ButtonBuilder.buildButton({
        text: `PAGE ${page} / ${safeTotal}`,
        style: 'default',
        callbackData: 'noop',
        forceVisible: true,
      }),
      ButtonBuilder.buildButton({
        settingKey: 'btn.nav.next',
        lang,
        callbackData: nextCb,
        disabled: page >= safeTotal,
        forceVisible: true,
      }),
    ])
  );

  rows.push(
    ButtonBuilder.buildActionRow([
      ButtonBuilder.buildButton({
        settingKey: 'btn.nav.back',
        lang,
        callbackData: 'm:prod',
        forceVisible: true,
      }),
      ButtonBuilder.buildButton({
        settingKey: 'btn.nav.home',
        lang,
        callbackData: 'm:home',
        forceVisible: true,
      }),
    ])
  );

  return { inline_keyboard: filterNonEmptyRows(rows) };
  });
}

/**
 * Product Family List Inline Buttons (V3 Phase 1 & Phase 3)
 * Example button: [ 📦 Muse AI ▸ 8 Plans ] -> fam:muse_ai:cat_ai-tools:1
 */
export function getFamilyListKeyboard(params: {
  families: Array<{
    familyKey: string;
    familyName: string;
    iconEmoji?: string;
    planCount: number;
    minPrice?: string;
    isFeatured?: boolean;
  }>;
  page: number;
  totalPages: number;
  catId: string;
  lang?: SupportedLanguage;
  paginationPrefix?: 'cat' | 'feat' | 'srch';
}): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const { families, page, totalPages, catId, lang = 'en', paginationPrefix = 'cat' } = params;
    const rows: TelegramInlineKeyboardButton[][] = [];
    const safeTotal = Math.max(1, totalPages);
    const safeCat = (catId || 'all').slice(0, 22);

    for (const fam of families) {
      const planWord = fam.planCount === 1 ? 'Plan' : 'Plans';
      const star = fam.isFeatured ? '⭐ ' : '';
      const label = `📦 ${star}${fam.familyName} ▸ ${fam.planCount} ${planWord}`.slice(0, 52);
      rows.push(
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({
            text: label,
            style: 'primary',
            callbackData: `fam:${fam.familyKey.slice(0, 22)}:${safeCat}:${page}`,
            forceVisible: true,
          }),
        ])
      );
    }

    const prevCb =
      page > 1
        ? paginationPrefix === 'cat'
          ? `cat:${catId}:${page - 1}`
          : `${paginationPrefix}:${page - 1}`
        : 'noop';
    const nextCb =
      page < safeTotal
        ? paginationPrefix === 'cat'
          ? `cat:${catId}:${page + 1}`
          : `${paginationPrefix}:${page + 1}`
        : 'noop';

    if (safeTotal > 1) {
      rows.push(
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({
            settingKey: 'btn.nav.prev',
            lang,
            callbackData: prevCb,
            disabled: page <= 1,
            forceVisible: true,
          }),
          ButtonBuilder.buildButton({
            text: `PAGE ${page} / ${safeTotal}`,
            style: 'default',
            callbackData: 'noop',
            forceVisible: true,
          }),
          ButtonBuilder.buildButton({
            settingKey: 'btn.nav.next',
            lang,
            callbackData: nextCb,
            disabled: page >= safeTotal,
            forceVisible: true,
          }),
        ])
      );
    }

    rows.push(
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          settingKey: 'btn.cat.search',
          lang,
          callbackData: 'm:srch',
          forceVisible: true,
        }),
        ButtonBuilder.buildButton({
          settingKey: 'btn.nav.back',
          lang,
          callbackData: 'm:prod',
          forceVisible: true,
        }),
        ButtonBuilder.buildButton({
          settingKey: 'btn.nav.home',
          lang,
          callbackData: 'm:home',
          forceVisible: true,
        }),
      ])
    );

    return { inline_keyboard: filterNonEmptyRows(rows) };
  });
}

/**
 * Product Family Plans Selector Keyboard (V3 Phase 1)
 * Displays structured tier plans inside an opened Product Family:
 *   🥉 1 Billion Tokens — 2.50 USDT
 *   🥈 2 Billion Tokens — 4.50 USDT
 */
export function getFamilyPlansKeyboard(params: {
  familyKey: string;
  plans: Array<{
    id: string;
    planLabel: string;
    tierBadge: string;
    sellingPrice: string;
  }>;
  catId: string;
  catPage: number;
  planPage: number;
  totalPlanPages: number;
  lang?: SupportedLanguage;
}): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const { familyKey, plans, catId, catPage, planPage, totalPlanPages, lang = 'en' } = params;
    const rows: TelegramInlineKeyboardButton[][] = [];
    const safeTotal = Math.max(1, totalPlanPages);
    const safeCat = (catId || 'all').slice(0, 22);
    const safeFam = familyKey.slice(0, 22);

    for (const plan of plans) {
      const label = `${plan.tierBadge} ${plan.planLabel} — ${plan.sellingPrice} USDT`.slice(0, 56);
      rows.push(
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({
            text: label,
            style: 'default',
            callbackData: `p:${plan.id}:${safeCat}:${catPage}`,
            forceVisible: true,
          }),
        ])
      );
    }

    if (safeTotal > 1) {
      rows.push(
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({
            settingKey: 'btn.nav.prev',
            lang,
            callbackData: planPage > 1 ? `famp:${safeFam}:${safeCat}:${catPage}:${planPage - 1}` : 'noop',
            disabled: planPage <= 1,
            forceVisible: true,
          }),
          ButtonBuilder.buildButton({
            text: `${planPage} / ${safeTotal}`,
            style: 'default',
            callbackData: 'noop',
            forceVisible: true,
          }),
          ButtonBuilder.buildButton({
            settingKey: 'btn.nav.next',
            lang,
            callbackData: planPage < safeTotal ? `famp:${safeFam}:${safeCat}:${catPage}:${planPage + 1}` : 'noop',
            disabled: planPage >= safeTotal,
            forceVisible: true,
          }),
        ])
      );
    }

    const backCb = safeCat === 'srch' ? 'm:srch' : `cat:${safeCat}:${catPage}`;
    rows.push(
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          settingKey: 'btn.nav.back',
          lang,
          callbackData: backCb,
          forceVisible: true,
        }),
        ButtonBuilder.buildButton({
          settingKey: 'btn.nav.home',
          lang,
          callbackData: 'm:home',
          forceVisible: true,
        }),
      ])
    );

    return { inline_keyboard: filterNonEmptyRows(rows) };
  });
}

/**
 * Product Detail Inline Buttons (Quantity controls, Buy Now [success], More Details [primary], Prev/Next Product, Back to list, Home)
 */
export function getProductDetailKeyboard(params: {
  productId: string;
  quantity?: number;
  catId?: string;
  page?: number;
  prevProductId?: string | null;
  prevProductPage?: number;
  nextProductId?: string | null;
  nextProductPage?: number;
  lang?: SupportedLanguage;
}): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
  const {
    productId,
    quantity = 1,
    catId = 'all',
    page = 1,
    prevProductId = null,
    prevProductPage = page,
    nextProductId = null,
    nextProductPage = page,
    lang = 'en',
  } = params;

  const rows: TelegramInlineKeyboardButton[][] = [];

  const decQty = Math.max(1, quantity - 1);
  const incQty = quantity + 1;
  rows.push(
    ButtonBuilder.buildActionRow([
      ButtonBuilder.buildButton({
        text: '➖',
        style: 'default',
        callbackData: `qty:${productId}:${decQty}:${catId}:${page}`,
        forceVisible: true,
      }),
      ButtonBuilder.buildButton({
        text: `Qty: ${quantity}`,
        style: 'default',
        callbackData: 'noop',
        forceVisible: true,
      }),
      ButtonBuilder.buildButton({
        text: '➕',
        style: 'default',
        callbackData: `qty:${productId}:${incQty}:${catId}:${page}`,
        forceVisible: true,
      }),
    ])
  );

  rows.push(
    ButtonBuilder.buildActionRow([
      ButtonBuilder.buildButton({
        settingKey: 'btn.prod.buy_now',
        lang,
        callbackData: `buy:${productId}:${quantity}`,
        forceVisible: true,
      }),
      ButtonBuilder.buildButton({
        settingKey: 'btn.prod.more_details',
        lang,
        callbackData: `det:${productId}:${catId}:${page}`,
      }),
    ])
  );

  const productNavRow = ButtonBuilder.buildActionRow([
    prevProductId
      ? ButtonBuilder.buildButton({
          settingKey: 'btn.nav.prev_product',
          lang,
          callbackData: `p:${prevProductId}:${catId}:${prevProductPage}`,
          forceVisible: true,
        })
      : null,
    nextProductId
      ? ButtonBuilder.buildButton({
          settingKey: 'btn.nav.next_product',
          lang,
          callbackData: `p:${nextProductId}:${catId}:${nextProductPage}`,
          forceVisible: true,
        })
      : null,
  ]);
  if (productNavRow.length > 0) {
    rows.push(productNavRow);
  }

  rows.push(
    ButtonBuilder.buildActionRow([
      ButtonBuilder.buildButton({
        settingKey: 'btn.nav.back_to_list',
        lang,
        callbackData: `cat:${catId}:${page}`,
        forceVisible: true,
      }),
      ButtonBuilder.buildButton({
        settingKey: 'btn.nav.home',
        lang,
        callbackData: 'm:home',
        forceVisible: true,
      }),
    ])
  );

  return { inline_keyboard: filterNonEmptyRows(rows) };
  });
}

/**
 * Purchase Confirmation Keyboard (Confirm [success], Cancel [danger])
 */
export function getPurchaseConfirmKeyboard(
  productId: string,
  quantity: number,
  catId = 'all',
  page = 1,
  lang: SupportedLanguage = 'en'
): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => ({
    inline_keyboard: filterNonEmptyRows([
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          settingKey: 'btn.prod.confirm_buy',
          lang,
          callbackData: `buyc:${productId}:${quantity}`,
          forceVisible: true,
        }),
        ButtonBuilder.buildButton({
          settingKey: 'btn.prod.cancel',
          lang,
          callbackData: `p:${productId}:${catId}:${page}`,
          forceVisible: true,
        }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ settingKey: 'btn.nav.home', lang, callbackData: 'm:home', forceVisible: true }),
      ]),
    ]),
  }));
}

/**
 * More Details Screen Keyboard
 */
export function getMoreDetailsKeyboard(
  productId: string,
  catId = 'all',
  page = 1,
  lang: SupportedLanguage = 'en'
): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => ({
    inline_keyboard: filterNonEmptyRows([
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          settingKey: 'btn.nav.back_to_product',
          lang,
          callbackData: `p:${productId}:${catId}:${page}`,
          forceVisible: true,
        }),
        ButtonBuilder.buildButton({
          settingKey: 'btn.nav.home',
          lang,
          callbackData: 'm:home',
          forceVisible: true,
        }),
      ]),
    ]),
  }));
}

export function getProductCardKeyboard(
  productId: string,
  quantity = 1,
  backCatId = 'all',
  page = 1,
  lang: SupportedLanguage = 'en'
): TelegramInlineKeyboardMarkup {
  return getProductDetailKeyboard({
    productId,
    quantity,
    catId: backCatId,
    page,
    lang,
  });
}

/**
 * Get Free Stuff Hub Keyboard (Invite Friends, Giveaways, Rewards)
 */
export function getFreeStuffKeyboard(lang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = `free_stuff:${lang}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.free.invite', lang, callbackData: 'm:ref', forceVisible: true }),
          ButtonBuilder.buildButton({ settingKey: 'btn.free.giveaways', lang, callbackData: 'm:give', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.free.rewards', lang, callbackData: 'm:rew', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.nav.home', lang, callbackData: 'm:home', forceVisible: true }),
        ]),
      ]),
    });
  });
}

/**
 * Wallet Screen Keyboard (Balance, Add Funds, Transactions)
 */
export function getWalletKeyboard(lang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = `wallet:${lang}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.wall.balance', lang, callbackData: 'm:wall', forceVisible: true }),
          ButtonBuilder.buildButton({ settingKey: 'btn.wall.add_funds', lang, callbackData: 'm:dep', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.wall.history', lang, callbackData: 'w:hist', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.nav.home', lang, callbackData: 'm:home', forceVisible: true }),
        ]),
      ]),
    });
  });
}

/**
 * Orders Hub Keyboard (Active Orders, Order History)
 */
export function getOrdersMenuKeyboard(lang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = `orders_menu:${lang}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.ord.active', lang, callbackData: 'ord:act', forceVisible: true }),
          ButtonBuilder.buildButton({ settingKey: 'btn.ord.history', lang, callbackData: 'ord:hist', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.nav.home', lang, callbackData: 'm:home', forceVisible: true }),
        ]),
      ]),
    });
  });
}

/**
 * Payment Methods Keyboard
 */
export function getDepositMethodsKeyboard(lang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = `dep_methods:${lang}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.dep.binance', lang, callbackData: 'dep_m:binance' }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.dep.easypaisa', lang, callbackData: 'dep_m:easypaisa' }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.dep.jazzcash', lang, callbackData: 'dep_m:jazzcash' }),
        ]),
        ButtonBuilder.buildNavigationRow('m:wall', lang),
      ]),
    });
  });
}

/**
 * Support Menu Keyboard (Open Ticket, My Tickets, FAQ)
 */
export function getSupportMenuKeyboard(lang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = `support:${lang}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.supp.contact', lang, callbackData: 'supp:contact', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.supp.tickets', lang, callbackData: 'supp:list', forceVisible: true }),
          ButtonBuilder.buildButton({ settingKey: 'btn.supp.faq', lang, callbackData: 'supp:faq', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ settingKey: 'btn.nav.home', lang, callbackData: 'm:home', forceVisible: true }),
        ]),
      ]),
    });
  });
}

/**
 * Binance Invoice Action Keyboard (Order-ID Customer Flow)
 * Strictly TWO buttons: [ 🔎 SUBMIT ORDER ID ] (success) and [ ❌ CANCEL ] (danger)
 */
export function getBinanceInvoiceKeyboard(
  depositId: string,
  lang: SupportedLanguage = 'en'
): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: filterNonEmptyRows([
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          settingKey: 'btn.dep.bin_submit',
          lang,
          callbackData: `bin_tx:${depositId}`,
          forceVisible: true,
        }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          settingKey: 'btn.dep.cancel',
          lang,
          callbackData: 'm:dep',
          forceVisible: true,
        }),
      ]),
    ]),
  };
}

/**
 * Keyboard shown when customer submits an Order ID belonging to a payment sent before invoice creation.
 */
export function getPaymentBeforeInvoiceKeyboard(
  lang: SupportedLanguage = 'en',
  depositId?: string
): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: filterNonEmptyRows([
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          text: lang === 'ur' ? 'سپورٹ سے رابطہ کریں' : 'CONTACT SUPPORT',
          fallbackEmoji: '🎧',
          style: 'primary',
          callbackData: depositId ? `bin_sup:${depositId}` : 'm:supp',
          forceVisible: true,
        }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          text: lang === 'ur' ? 'موجودہ انوائس بنائیں' : 'CREATE CURRENT INVOICE',
          fallbackEmoji: '➕',
          style: 'success',
          callbackData: 'dep_m:binance',
          forceVisible: true,
        }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          settingKey: 'btn.nav.home',
          lang,
          callbackData: 'm:home',
          forceVisible: true,
        }),
      ]),
    ]),
  };
}

/**
 * Language Selection Keyboard
 */
export function getLanguageKeyboard(currentLang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = `lang_menu:${currentLang}`;
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;
    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({
            settingKey: 'btn.lang.en',
            lang: currentLang,
            suffix: currentLang === 'en' ? '✓' : '',
            style: currentLang === 'en' ? 'success' : 'primary',
            callbackData: 'lang:en',
            forceVisible: true,
          }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({
            settingKey: 'btn.lang.ur',
            lang: currentLang,
            suffix: currentLang === 'ur' ? '✓' : '',
            style: currentLang === 'ur' ? 'success' : 'primary',
            callbackData: 'lang:ur',
            forceVisible: true,
          }),
          ButtonBuilder.buildButton({
            settingKey: 'btn.lang.ur_ro',
            lang: currentLang,
            suffix: currentLang === 'ur-ro' ? '✓' : '',
            style: currentLang === 'ur-ro' ? 'success' : 'primary',
            callbackData: 'lang:ur-ro',
            forceVisible: true,
          }),
        ]),
        ButtonBuilder.buildNavigationRow('m:home', currentLang),
      ]),
    });
  });
}

/**
 * Admin Control Center Keyboard — Clean 6-section navigation preserving all backend powers
 */
export function getAdminMainMenuKeyboard(lang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
  const cacheKey = `admin_main:${lang}:${config.binance.diagnosticEnabled ? '1' : '0'}`;
  const cached = menuCache.get(cacheKey);
  if (cached) return cached;

  return menuCache.set(cacheKey, {
    inline_keyboard: filterNonEmptyRows([
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Overview', fallbackEmoji: '📊', style: 'primary', callbackData: 'adm:dash', forceVisible: true }),
        ButtonBuilder.buildButton({ text: 'Suppliers', fallbackEmoji: '🏭', style: 'primary', callbackData: 'adm:sup', forceVisible: true }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Store', fallbackEmoji: '🛍️', style: 'primary', callbackData: 'adm:sec:store', forceVisible: true }),
        ButtonBuilder.buildButton({ text: 'Growth', fallbackEmoji: '👥', style: 'primary', callbackData: 'adm:sec:growth', forceVisible: true }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Support', fallbackEmoji: '🎫', style: 'primary', callbackData: 'adm:tkt', forceVisible: true }),
        ButtonBuilder.buildButton({ text: 'Settings', fallbackEmoji: '⚙️', style: 'default', callbackData: 'adm:set', forceVisible: true }),
      ]),
      ...(config.binance.diagnosticEnabled
        ? [
            ButtonBuilder.buildActionRow([
              ButtonBuilder.buildButton({
                text: 'BINANCE HISTORY DIAGNOSTIC',
                fallbackEmoji: '🔬',
                style: 'primary',
                callbackData: 'adm:bin_diag',
                forceVisible: true,
              }),
            ]),
          ]
        : []),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ settingKey: 'btn.adm.exit', lang, callbackData: 'm:home', forceVisible: true }),
      ]),
    ]),
  });
  });
}

/**
 * Admin Overview Section Keyboard
 */
export function getAdminOverviewKeyboard(): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = 'admin_sec:overview';
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Profit Analytics', fallbackEmoji: '📈', style: 'success', callbackData: 'adm:profit', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Partner API', fallbackEmoji: '🔑', style: 'primary', callbackData: 'adm:api', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Sync Catalogue', fallbackEmoji: '🔄', style: 'primary', callbackData: 'adm:sync', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Pending Deposits', fallbackEmoji: '💳', style: 'primary', callbackData: 'adm:dep', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Launch Audit', fallbackEmoji: '🚀', style: 'success', callbackData: 'adm:audit', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Perf Benchmark', fallbackEmoji: '⚡', style: 'default', callbackData: 'adm:perf', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'System Health', fallbackEmoji: '🩺', style: 'default', callbackData: 'adm:hlth', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Diagnostics', fallbackEmoji: '🔬', style: 'default', callbackData: 'adm:diag', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Control Center', fallbackEmoji: '⬅️', style: 'default', callbackData: 'adm:main', forceVisible: true }),
        ]),
      ]),
    });
  });
}

/**
 * Admin Store Management Section Keyboard
 */
export function getAdminStoreSectionKeyboard(): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = 'admin_sec:store';
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Products', fallbackEmoji: '🛍️', style: 'primary', callbackData: 'adm:prod:1', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Categories', fallbackEmoji: '🗂️', style: 'default', callbackData: 'adm:cat', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Create Product / XERO', fallbackEmoji: '➕', style: 'success', callbackData: 'adm:prod_new', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Product Families', fallbackEmoji: '📦', style: 'primary', callbackData: 'adm:fam:1', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Pricing Center', fallbackEmoji: '💰', style: 'primary', callbackData: 'adm:price', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Product Mapping', fallbackEmoji: '🧠', style: 'primary', callbackData: 'adm:sup_map', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Orders', fallbackEmoji: '📦', style: 'primary', callbackData: 'adm:ord', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Deposits', fallbackEmoji: '💳', style: 'primary', callbackData: 'adm:dep', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Wallets', fallbackEmoji: '💰', style: 'default', callbackData: 'adm:wal', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Profit Analytics', fallbackEmoji: '📈', style: 'success', callbackData: 'adm:profit', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Partner API', fallbackEmoji: '🔑', style: 'primary', callbackData: 'adm:api', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Control Center', fallbackEmoji: '⬅️', style: 'default', callbackData: 'adm:main', forceVisible: true }),
        ]),
      ]),
    });
  });
}

/**
 * Admin Growth & Promotions Section Keyboard
 */
export function getAdminGrowthSectionKeyboard(): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = 'admin_sec:growth';
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Referrals', fallbackEmoji: '👥', style: 'primary', callbackData: 'adm:ref', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Giveaways', fallbackEmoji: '🎁', style: 'primary', callbackData: 'adm:gw', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Auto Promo', fallbackEmoji: '📣', style: 'primary', callbackData: 'adm:promo', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Channel Alerts', fallbackEmoji: '🚀', style: 'success', callbackData: 'adm:ch_ann', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Broadcasts', fallbackEmoji: '📢', style: 'default', callbackData: 'adm:ann', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Required Channels', fallbackEmoji: '📡', style: 'default', callbackData: 'adm:ch', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Control Center', fallbackEmoji: '⬅️', style: 'default', callbackData: 'adm:main', forceVisible: true }),
        ]),
      ]),
    });
  });
}

/**
 * Admin Supplier Center Hub Keyboard
 */
export function getAdminSupplierCenterKeyboard(): TelegramInlineKeyboardMarkup {
  return perfTracker.measureRender(() => {
    const cacheKey = 'admin_sec:suppliers';
    const cached = menuCache.get(cacheKey);
    if (cached) return cached;

    return menuCache.set(cacheKey, {
      inline_keyboard: filterNonEmptyRows([
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Overview', fallbackEmoji: '📊', style: 'primary', callbackData: 'adm:sup_ov', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Suppliers', fallbackEmoji: '🏭', style: 'primary', callbackData: 'adm:sup_list', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Supplier Intelligence', fallbackEmoji: '🧠', style: 'success', callbackData: 'adm:sup_intel', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Sync', fallbackEmoji: '🔄', style: 'primary', callbackData: 'adm:sup_sync_hub', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Balances', fallbackEmoji: '💰', style: 'default', callbackData: 'adm:sup_bals', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Product Mapping', fallbackEmoji: '🔗', style: 'primary', callbackData: 'adm:sup_map', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Health', fallbackEmoji: '📈', style: 'default', callbackData: 'adm:sup_hlth', forceVisible: true }),
        ]),
        ButtonBuilder.buildActionRow([
          ButtonBuilder.buildButton({ text: 'Diagnostics', fallbackEmoji: '🔬', style: 'default', callbackData: 'adm:sup_diag_hub', forceVisible: true }),
          ButtonBuilder.buildButton({ text: 'Control Center', fallbackEmoji: '⬅️', style: 'default', callbackData: 'adm:main', forceVisible: true }),
        ]),
      ]),
    });
  });
}

/**
 * Prebuild and warm common menus in memory so initial navigation is instant.
 */
export function preloadCommonMenus(): number {
  const langs: SupportedLanguage[] = ['en', 'ur', 'ur-ro'];
  for (const lang of langs) {
    getCustomerMainInlineKeyboard(false, lang);
    getCustomerMainInlineKeyboard(true, lang);
    getFreeStuffKeyboard(lang);
    getWalletKeyboard(lang);
    getOrdersMenuKeyboard(lang);
    getDepositMethodsKeyboard(lang);
    getSupportMenuKeyboard(lang);
    getLanguageKeyboard(lang);
    getStaleMenuKeyboard(lang);
    getBackHomeKeyboard('m:home', lang);
    getBackHomeKeyboard('m:prod', lang);
    getBackHomeKeyboard('m:free', lang);
    getBackHomeKeyboard('m:wall', lang);
    getBackHomeKeyboard('m:ord', lang);
    getBackHomeKeyboard('m:supp', lang);
    getBackHomeKeyboard('m:dep', lang);
    getAdminMainMenuKeyboard(lang);
  }
  getAdminOverviewKeyboard();
  getAdminStoreSectionKeyboard();
  getAdminGrowthSectionKeyboard();
  getAdminSupplierCenterKeyboard();
  return menuCache.size();
}

/**
 * Admin UI Customization Center Keyboard
 */
export function getAdminUiCenterKeyboard(): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: filterNonEmptyRows([
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Main Menu Buttons', fallbackEmoji: '🏠', style: 'primary', callbackData: 'adm:uis:main_menu:1' }),
        ButtonBuilder.buildButton({ text: 'Category Buttons', fallbackEmoji: '🗂️', style: 'primary', callbackData: 'adm:uis:categories:1' }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Product & Buy', fallbackEmoji: '🛍️', style: 'primary', callbackData: 'adm:uis:product_detail:1' }),
        ButtonBuilder.buildButton({ text: 'Wallet & Deposit', fallbackEmoji: '💳', style: 'primary', callbackData: 'adm:uis:wallet_dep:1' }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Nav & Language', fallbackEmoji: '🧭', style: 'primary', callbackData: 'adm:uis:navigation:1' }),
        ButtonBuilder.buildButton({ text: 'Texts & Messages', fallbackEmoji: '📝', style: 'primary', callbackData: 'adm:uis:messages:1' }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Slash Commands', fallbackEmoji: '⌨️', style: 'primary', callbackData: 'adm:uis:commands:1' }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Export UI JSON', fallbackEmoji: '📤', style: 'default', callbackData: 'adm:ui_exp' }),
        ButtonBuilder.buildButton({ text: 'Import UI JSON', fallbackEmoji: '📥', style: 'default', callbackData: 'adm:ui_imp' }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Reset ALL UI Defaults', fallbackEmoji: '⚠️', style: 'danger', callbackData: 'adm:ui_rst_all' }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'BACK TO ADMIN', fallbackEmoji: '⬅️', style: 'default', callbackData: 'adm:main' }),
      ]),
    ]),
  };
}

/**
 * Admin UI Section Item Picker Keyboard
 */
export function getAdminUiSectionKeyboard(
  section: UISection,
  items: UISettingRecord[],
  page: number,
  totalPages: number,
  lang: SupportedLanguage
): TelegramInlineKeyboardMarkup {
  const rows: TelegramInlineKeyboardButton[][] = [];
  for (const item of items) {
    const visIcon = item.isVisible ? '👁️' : '🙈';
    const styleBadge = item.buttonStyle !== 'default' ? ` [${item.buttonStyle}]` : '';
    const emojiBadge = item.customEmojiId ? ' ✨' : item.fallbackEmoji ? ` ${item.fallbackEmoji}` : '';
    const label = `${visIcon}${emojiBadge} ${item.settingKey}${styleBadge}`.slice(0, 48);
    rows.push(
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          text: label,
          style: item.buttonStyle,
          callbackData: `adm:uie:${item.settingKey}:${lang}`,
          forceVisible: true,
        }),
      ])
    );
  }

  if (totalPages > 1) {
    rows.push(
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          text: 'PREV',
          fallbackEmoji: '⬅️',
          style: page > 1 ? 'primary' : 'default',
          callbackData: page > 1 ? `adm:uis:${section}:${page - 1}` : 'noop',
        }),
        ButtonBuilder.buildButton({ text: `${page}/${totalPages}`, style: 'default', callbackData: 'noop' }),
        ButtonBuilder.buildButton({
          text: 'NEXT ➡️',
          style: page < totalPages ? 'primary' : 'default',
          callbackData: page < totalPages ? `adm:uis:${section}:${page + 1}` : 'noop',
        }),
      ])
    );
  }

  rows.push(
    ButtonBuilder.buildActionRow([
      ButtonBuilder.buildButton({
        text: `Reset Section (${lang.toUpperCase()})`,
        fallbackEmoji: '🔄',
        style: 'danger',
        callbackData: `adm:ui_rs:${section}:${lang}`,
      }),
    ])
  );
  rows.push(
    ButtonBuilder.buildActionRow([
      ButtonBuilder.buildButton({ text: 'UI CENTER', fallbackEmoji: '⬅️', style: 'default', callbackData: 'adm:ui' }),
      ButtonBuilder.buildButton({ text: 'ADMIN', fallbackEmoji: '👑', style: 'default', callbackData: 'adm:main' }),
    ])
  );

  return { inline_keyboard: filterNonEmptyRows(rows) };
}

/**
 * Admin UI Single Item Editor Keyboard
 */
export function getAdminUiItemEditorKeyboard(item: UISettingRecord): TelegramInlineKeyboardMarkup {
  const k = item.settingKey;
  const l = item.languageCode;
  const nextLang: SupportedLanguage = l === 'en' ? 'ur' : l === 'ur' ? 'ur-ro' : 'en';

  return {
    inline_keyboard: filterNonEmptyRows([
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Edit Text', fallbackEmoji: '✏️', style: 'primary', callbackData: `adm:uit:${k}:${l}` }),
        ButtonBuilder.buildButton({ text: 'Edit Emoji', fallbackEmoji: '😀', style: 'primary', callbackData: `adm:uiem:${k}:${l}` }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Blue', fallbackEmoji: '🔵', style: 'primary', callbackData: `adm:uist:${k}:${l}:primary` }),
        ButtonBuilder.buildButton({ text: 'Green', fallbackEmoji: '🟢', style: 'success', callbackData: `adm:uist:${k}:${l}:success` }),
        ButtonBuilder.buildButton({ text: 'Red', fallbackEmoji: '🔴', style: 'danger', callbackData: `adm:uist:${k}:${l}:danger` }),
        ButtonBuilder.buildButton({ text: 'Default', fallbackEmoji: '⚪', style: 'default', callbackData: `adm:uist:${k}:${l}:default` }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          text: item.isVisible ? 'Hide Button' : 'Show Button',
          fallbackEmoji: item.isVisible ? '🙈' : '👁️',
          style: 'default',
          callbackData: `adm:uiv:${k}:${l}`,
        }),
        ButtonBuilder.buildButton({
          text: `Lang: ${l.toUpperCase()} → ${nextLang.toUpperCase()}`,
          fallbackEmoji: '🌐',
          style: 'default',
          callbackData: `adm:uie:${k}:${nextLang}`,
        }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ text: 'Reset Item', fallbackEmoji: '🔄', style: 'danger', callbackData: `adm:uir:${k}:${l}` }),
        ButtonBuilder.buildButton({ text: 'BACK', fallbackEmoji: '⬅️', style: 'default', callbackData: `adm:uis:${item.section}:1` }),
      ]),
    ]),
  };
}

/**
 * Customer API Center Keyboard
 */
export function getApiCenterKeyboard(hasKey: boolean, isActive: boolean, lang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  return {
    inline_keyboard: filterNonEmptyRows([
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          text: hasKey ? 'Rotate API Key' : 'Generate API Key',
          fallbackEmoji: hasKey ? '🔄' : '➕',
          style: 'success',
          callbackData: 'api:rot',
          forceVisible: true,
        }),
        ButtonBuilder.buildButton({
          text: 'View API Key',
          fallbackEmoji: '👁️',
          style: 'primary',
          callbackData: 'api:view',
          forceVisible: true,
        }),
      ]),
      ...(hasKey
        ? [
            ButtonBuilder.buildActionRow([
              ButtonBuilder.buildButton({
                text: isActive ? 'Revoke Key' : 'Activate Key',
                fallbackEmoji: isActive ? '⛔' : '✅',
                style: isActive ? 'danger' : 'success',
                callbackData: 'api:tog',
                forceVisible: true,
              }),
              ButtonBuilder.buildButton({
                text: 'API Usage & Stats',
                fallbackEmoji: '📊',
                style: 'primary',
                callbackData: 'api:usage',
                forceVisible: true,
              }),
            ]),
          ]
        : []),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          text: 'API Orders',
          fallbackEmoji: '📦',
          style: 'primary',
          callbackData: 'api:ords',
          forceVisible: true,
        }),
        ButtonBuilder.buildButton({
          text: 'API Docs & Hub',
          fallbackEmoji: '📚',
          style: 'primary',
          callbackData: 'api:docs',
          forceVisible: true,
        }),
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({ settingKey: 'btn.nav.home', lang, callbackData: 'm:home', forceVisible: true }),
      ]),
    ]),
  };
}

/**
 * API Documentation Center Keyboard
 */
export function getApiDocsKeyboard(lang: SupportedLanguage = 'en'): TelegramInlineKeyboardMarkup {
  const hostUrl = config.telegram.webhookUrl
    ? new URL(config.telegram.webhookUrl).origin
    : 'https://api.masterxero.com';

  return {
    inline_keyboard: filterNonEmptyRows([
      ButtonBuilder.buildActionRow([
        { text: '📖 API Documentation', url: `${hostUrl}/docs` },
        { text: '🔌 OpenAPI / Swagger', url: `${hostUrl}/swagger` },
      ]),
      ButtonBuilder.buildActionRow([
        { text: '📬 Postman Collection', url: `${hostUrl}/postman.json` },
        { text: '📦 SDK Specifications', url: `${hostUrl}/docs/sdk/MASTER_XERO_SDK_SPECIFICATIONS.md` },
      ]),
      ButtonBuilder.buildActionRow([
        ButtonBuilder.buildButton({
          text: 'Back to API Center',
          fallbackEmoji: '⬅️',
          style: 'default',
          callbackData: 'm:api',
          forceVisible: true,
        }),
      ]),
    ]),
  };
}

