/**
 * MASTER XERO API V1 — Node.js / TypeScript Integration Kit
 * Covers: Authentication, Fetching Products & Categories, Search, Quotes,
 * Order Creation (Idempotent), Wallet Lookup, and Order Tracking.
 */

export interface MasterXeroConfig {
  baseUrl: string; // e.g. "https://masterxero-production.up.railway.app/api/v1"
  apiKey: string;  // "mx_live_xxxxx" or MASTER_XERO_API_KEY
}

export class MasterXeroNodeClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: MasterXeroConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.apiKey = config.apiKey.trim();
  }

  // 1. Authentication & Rate-Limit Aware Request Helper
  private async request<T>(path: string, init?: RequestInit): Promise<{ data: T; rateLimit: { limit: number; remaining: number; reset: number } }> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-API-Key': this.apiKey,
        ...(init?.headers || {}),
      },
    });

    const rateLimit = {
      limit: Number(res.headers.get('x-ratelimit-limit') || 120),
      remaining: Number(res.headers.get('x-ratelimit-remaining') || 120),
      reset: Number(res.headers.get('x-ratelimit-reset') || 0),
    };

    const json = (await res.json()) as any;
    if (!res.ok || json.ok === false) {
      throw new Error(`MASTER XERO API Error (${res.status}): ${json.error || res.statusText}`);
    }
    return { data: json as T, rateLimit };
  }

  // 2. Fetching Categories, Product Families & Single Product Detail
  async getCategories() {
    return (await this.request<any>('/categories')).data;
  }

  async getProducts(params?: { categoryId?: string; family?: string; featured?: boolean; flat?: boolean; page?: number; pageSize?: number }) {
    const qs = new URLSearchParams();
    if (params?.categoryId) qs.set('categoryId', params.categoryId);
    if (params?.family) qs.set('family', params.family);
    if (params?.featured) qs.set('featured', 'true');
    if (params?.flat) qs.set('flat', 'true');
    if (params?.page) qs.set('page', String(params.page));
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return (await this.request<any>(`/products${query}`)).data;
  }

  async getProductById(productId: string) {
    return (await this.request<any>(`/product/${encodeURIComponent(productId)}`)).data;
  }

  // 3. Search Product Families
  async searchProducts(keyword: string, page = 1, pageSize = 12) {
    const qs = new URLSearchParams({ q: keyword, page: String(page), pageSize: String(pageSize) });
    return (await this.request<any>(`/search?${qs.toString()}`)).data;
  }

  // 4. Live Price & Stock Quote
  async getQuote(productId: string, quantity = 1) {
    const qs = new URLSearchParams({ productId, quantity: String(quantity) });
    return (await this.request<any>(`/quote?${qs.toString()}`)).data;
  }

  // 5. Order Creation (Idempotent + Price Lock)
  async createOrder(params: {
    productId: string;
    quantity: number;
    customerEmail?: string;
    idempotencyKey: string;
    expectedUnitPrice?: string;
    userId?: string;
  }) {
    return (
      await this.request<any>('/order', {
        method: 'POST',
        body: JSON.stringify(params),
      })
    ).data;
  }

  // 6. Wallet Lookup & Partner Stats
  async getWallet(limit = 10) {
    return (await this.request<any>(`/wallet?limit=${limit}`)).data;
  }

  async getStats() {
    return (await this.request<any>('/stats')).data;
  }

  // 7. Order Tracking & Order History
  async getOrder(orderId: string) {
    return (await this.request<any>(`/order/${encodeURIComponent(orderId)}`)).data;
  }

  async listOrders(limit = 20) {
    return (await this.request<any>(`/orders?limit=${limit}`)).data;
  }
}
