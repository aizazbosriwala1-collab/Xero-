/**
 * MASTER XERO API V1 — React Storefront Integration Kit
 * Connects to your BFF proxy (/api/store) or MASTER XERO API V1 (/api/v1/*).
 * Covers: Categories, Product Families, Search, Live Quotes, Order Creation, Wallet, and Order Tracking.
 */

import React, { useEffect, useState } from 'react';

export function MasterXeroStorefront({
  apiBase = '/api/v1', // In external React apps use your BFF proxy or 'https://masterxero-production.up.railway.app/api/v1'
  partnerApiKey,
}: {
  apiBase?: string;
  partnerApiKey?: string;
}) {
  const [categories, setCategories] = useState<any[]>([]);
  const [families, setFamilies] = useState<any[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [quote, setQuote] = useState<any | null>(null);
  const [wallet, setWallet] = useState<any | null>(null);
  const [activeOrder, setActiveOrder] = useState<any | null>(null);
  const [email, setEmail] = useState<string>('');
  const [error, setError] = useState<string>('');

  // 1. Authentication Header Builder (recommend BFF proxy in production)
  const buildHeaders = () => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (partnerApiKey) headers['X-API-Key'] = partnerApiKey;
    return headers;
  };

  // 2. Fetch Categories & Product Families
  useEffect(() => {
    fetch(`${apiBase}/categories`, { headers: buildHeaders() })
      .then(r => r.json())
      .then(d => d.ok && setCategories(d.categories || []))
      .catch(e => setError(e.message));
  }, [apiBase]);

  useEffect(() => {
    const url = selectedCategory
      ? `${apiBase}/products?categoryId=${encodeURIComponent(selectedCategory)}`
      : `${apiBase}/products`;
    fetch(url, { headers: buildHeaders() })
      .then(r => r.json())
      .then(d => d.ok && setFamilies(d.families || []))
      .catch(e => setError(e.message));
  }, [apiBase, selectedCategory]);

  // 3. Search Product Families
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    const res = await fetch(`${apiBase}/search?q=${encodeURIComponent(searchQuery)}`, { headers: buildHeaders() });
    const data = await res.json();
    if (data.ok) setFamilies(data.families || []);
  };

  // 4. Request Live Quote
  const handleQuote = async (productId: string, quantity = 1) => {
    setError('');
    const res = await fetch(`${apiBase}/quote?productId=${encodeURIComponent(productId)}&quantity=${quantity}`, {
      headers: buildHeaders(),
    });
    const data = await res.json();
    if (data.ok) setQuote(data.quote);
    else setError(data.error || 'Could not fetch quote');
  };

  // 5. Place Order
  const handlePlaceOrder = async () => {
    if (!quote) return;
    setError('');
    const res = await fetch(`${apiBase}/order`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({
        productId: quote.productId,
        quantity: quote.quantity,
        customerEmail: email || undefined,
        expectedUnitPrice: quote.unitPrice,
        idempotencyKey: `react_${quote.productId}_${Date.now()}`,
      }),
    });
    const data = await res.json();
    if (data.ok) setActiveOrder(data.order);
    else setError(data.error || 'Order failed');
  };

  // 6. Wallet Lookup
  const handleLoadWallet = async () => {
    const res = await fetch(`${apiBase}/wallet`, { headers: buildHeaders() });
    const data = await res.json();
    if (data.ok) setWallet(data.wallet);
  };

  // 7. Order Tracking & Credential Polling
  const handleTrackOrder = async (orderId: string) => {
    const res = await fetch(`${apiBase}/order/${encodeURIComponent(orderId)}`, { headers: buildHeaders() });
    const data = await res.json();
    if (data.ok) setActiveOrder(data.order);
  };

  return (
    <div>
      <h2>MASTER XERO Storefront Integration Reference</h2>
      {error && <p role="alert">{error}</p>}

      <div>
        <button onClick={handleLoadWallet}>Check Partner Wallet</button>
        {wallet && <span>Available: {wallet.available} {wallet.currency}</span>}
      </div>

      <form onSubmit={handleSearch}>
        <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Search Muse, ChatGPT, Spotify..." />
        <button type="submit">Search</button>
      </form>

      <div>
        {categories.map(cat => (
          <button key={cat.id} onClick={() => setSelectedCategory(cat.id)}>
            {cat.name} ({cat.familyCount})
          </button>
        ))}
      </div>

      <div>
        {families.map(fam => (
          <div key={fam.familyKey}>
            <h3>{fam.iconEmoji} {fam.familyName} ({fam.planCount} Plans — From ${fam.minPrice} USDT)</h3>
            {fam.plans?.map((plan: any) => (
              <button key={plan.id} onClick={() => handleQuote(plan.id, 1)}>
                {plan.tierBadge} {plan.planLabel} — ${plan.sellingPrice} USDT
              </button>
            ))}
          </div>
        ))}
      </div>

      {quote && (
        <div>
          <h4>Live Quote: {quote.name} — ${quote.totalPrice} {quote.currency}</h4>
          {quote.requiresEmail && (
            <input value={email} onChange={e => setEmail(e.target.value)} placeholder="Delivery email required" />
          )}
          <button disabled={!quote.inStock} onClick={handlePlaceOrder}>
            Confirm Purchase
          </button>
        </div>
      )}

      {activeOrder && (
        <div>
          <h4>Order {activeOrder.orderId || activeOrder.id} — Status: {activeOrder.status}</h4>
          <button onClick={() => handleTrackOrder(activeOrder.orderId || activeOrder.id)}>Refresh Status</button>
          <pre>{JSON.stringify(activeOrder.deliveredItems, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
