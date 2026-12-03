/**
 * MASTER XERO API V1 — Next.js App Router Backend-For-Frontend (BFF) Kit
 * Keeps your Partner API Key (mx_live_xxxxx) or MASTER_XERO_API_KEY strictly on the server.
 * Covers: Authentication, Products, Search, Quotes, Order Creation, Wallet, and Order Tracking.
 */

const XERO_API_BASE = process.env.MASTER_XERO_API_URL || 'https://masterxero-production.up.railway.app/api/v1';
const XERO_API_KEY = process.env.MASTER_XERO_API_KEY || 'mx_live_replace_me';

async function xeroServerFetch(path: string, init?: RequestInit) {
  const res = await fetch(`${XERO_API_BASE}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-API-Key': XERO_API_KEY,
      ...(init?.headers || {}),
    },
    cache: 'no-store',
  });
  const data = await res.json();
  return { status: res.status, data };
}

/**
 * GET /api/store?action=categories|products|search|quote|wallet|order|orders
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'products';

  if (action === 'categories') {
    const { status, data } = await xeroServerFetch('/categories');
    return Response.json(data, { status });
  }

  if (action === 'products') {
    const categoryId = searchParams.get('categoryId') || '';
    const family = searchParams.get('family') || '';
    const qs = new URLSearchParams();
    if (categoryId) qs.set('categoryId', categoryId);
    if (family) qs.set('family', family);
    const { status, data } = await xeroServerFetch(`/products?${qs.toString()}`);
    return Response.json(data, { status });
  }

  if (action === 'search') {
    const q = searchParams.get('q') || '';
    const { status, data } = await xeroServerFetch(`/search?q=${encodeURIComponent(q)}`);
    return Response.json(data, { status });
  }

  if (action === 'quote') {
    const productId = searchParams.get('productId') || '';
    const quantity = searchParams.get('quantity') || '1';
    const { status, data } = await xeroServerFetch(
      `/quote?productId=${encodeURIComponent(productId)}&quantity=${encodeURIComponent(quantity)}`
    );
    return Response.json(data, { status });
  }

  if (action === 'wallet') {
    const { status, data } = await xeroServerFetch('/wallet?limit=10');
    return Response.json(data, { status });
  }

  if (action === 'order') {
    const orderId = searchParams.get('orderId') || '';
    const { status, data } = await xeroServerFetch(`/order/${encodeURIComponent(orderId)}`);
    return Response.json(data, { status });
  }

  if (action === 'orders') {
    const { status, data } = await xeroServerFetch('/orders?limit=20');
    return Response.json(data, { status });
  }

  if (action === 'stats') {
    const { status, data } = await xeroServerFetch('/stats');
    return Response.json(data, { status });
  }

  return Response.json({ ok: false, error: 'Unsupported action' }, { status: 400 });
}

/**
 * POST /api/store — Place an Idempotent Order
 */
export async function POST(request: Request) {
  const body = await request.json();
  const { productId, quantity = 1, customerEmail, expectedUnitPrice, idempotencyKey } = body;

  const { status, data } = await xeroServerFetch('/order', {
    method: 'POST',
    body: JSON.stringify({
      productId,
      quantity,
      customerEmail,
      expectedUnitPrice,
      idempotencyKey: idempotencyKey || `nextjs_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    }),
  });

  return Response.json(data, { status });
}
