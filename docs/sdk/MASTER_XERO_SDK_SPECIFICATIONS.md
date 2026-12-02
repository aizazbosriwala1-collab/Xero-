# MASTER XERO Official SDK Starter Specifications

Version: `1.0.0`  
Status: **Design Specification Only (No Package Build Required)**  
Target Gateway: `MASTER XERO API V1` (`/api/v1/*`)

This document defines the official class interfaces, method signatures, authentication patterns, and response models for future official MASTER XERO SDKs across **Node.js/TypeScript**, **PHP**, **Flutter/Dart**, and **Python**.

---

## 1. Shared SDK Design Principles

1. **Unified Method Names**: Every SDK exposes identical domain methods:
   - `getManifest()` -> `GET /api/v1/`
   - `getCategories()` -> `GET /api/v1/categories`
   - `getProducts(params)` -> `GET /api/v1/products`
   - `getFamily(familyKey)` -> `GET /api/v1/products?family={familyKey}`
   - `getProduct(productId)` -> `GET /api/v1/product/{productId}`
   - `search(query, params)` -> `GET /api/v1/search`
   - `getQuote(productId, quantity)` -> `GET /api/v1/quote`
   - `createOrder(request)` -> `POST /api/v1/order`
   - `getOrder(orderId)` -> `GET /api/v1/order/{orderId}`
   - `listOrders(limit)` -> `GET /api/v1/orders`
   - `getWallet(limit)` -> `GET /api/v1/wallet`
   - `getStats()` -> `GET /api/v1/stats`
2. **Automatic Rate-Limit Parsing**: Every SDK extracts `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` into a typed `RateLimitInfo` metadata object and raises a typed `MasterXeroRateLimitError` on `HTTP 429`.
3. **Zero Supplier Exposure**: SDK models strictly type retail `USDT` fields (`sellingPrice`, `unitPrice`, `totalPrice`) with zero supplier attributes.

---

## 2. MasterXero Node.js / TypeScript SDK (`@masterxero/sdk`)

### 2.1 Initialization & Authentication
```ts
export interface MasterXeroClientOptions {
  baseUrl: string;          // e.g. "https://api.masterxero.com"
  apiKey: string;           // "mx_live_xxxxx" or MASTER_XERO_API_KEY
  defaultUserId?: string;   // Optional X-User-Id for Master BFF mode
  timeoutMs?: number;       // Default 10000
}
```

### 2.2 Response Models
```ts
export interface RateLimitMeta {
  limit?: number;
  remaining?: number;
  resetEpochSeconds?: number;
}

export interface CategoryDTO {
  id: string;
  slug: string;
  name: string;
  familyCount: number;
  planCount: number;
}

export interface PlanDTO {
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
  plans: PlanDTO[];
}

export interface QuoteDTO {
  productId: string;
  name: string;
  planLabel: string;
  unitPrice: string;
  quantity: number;
  totalPrice: string;
  currency: 'USDT';
  inStock: boolean;
  stock: number;
  isUnlimited: boolean;
  requiresEmail: boolean;
}

export interface CreateOrderInput {
  productId: string;
  quantity?: number;
  customerEmail?: string;
  idempotencyKey?: string;
  expectedUnitPrice?: string;
  userId?: string;
}
```

### 2.3 Usage Example
```ts
const client = new MasterXeroClient({
  baseUrl: process.env.MASTER_XERO_URL!,
  apiKey: process.env.MASTER_XERO_PARTNER_KEY!, // mx_live_xxxxx
});

const quote = await client.getQuote('sp_muse_1b', 1);
if (quote.inStock) {
  const order = await client.createOrder({
    productId: 'sp_muse_1b',
    quantity: 1,
    expectedUnitPrice: quote.unitPrice,
    idempotencyKey: 'sdk_ord_1001',
  });
  console.log(order.orderId, order.deliveredItems);
}
```

---

## 3. MasterXero PHP SDK (`masterxero/masterxero-php`)

### 3.1 Class Specification
```php
namespace MasterXero\Sdk;

class MasterXeroClient {
    public function __construct(
        string $baseUrl,
        string $apiKey,
        int $timeoutSeconds = 10
    );

    public function getCategories(): array;
    public function getProducts(array $filters = []): array;
    public function getProduct(string $productId): array;
    public function search(string $query, int $page = 1, int $pageSize = 12): array;
    public function getQuote(string $productId, int $quantity = 1): array;
    public function createOrder(array $payload): array;
    public function getOrder(string $orderId): array;
    public function listOrders(int $limit = 20): array;
    public function getWallet(int $limit = 10): array;
    public function getStats(): array;
}
```

### 3.2 Usage Example
```php
$xero = new \MasterXero\Sdk\MasterXeroClient(
    'https://api.masterxero.com',
    getenv('MASTER_XERO_PARTNER_KEY')
);

$quote = $xero->getQuote('sp_muse_1b', 1);
$order = $xero->createOrder([
    'productId' => 'sp_muse_1b',
    'quantity' => 1,
    'expectedUnitPrice' => $quote['quote']['unitPrice'],
    'idempotencyKey' => 'php_ord_' . uniqid(),
]);
```

---

## 4. MasterXero Flutter / Dart SDK (`master_xero_sdk`)

> **Important Security Note**: When used in a Flutter mobile app, authenticated calls (`createOrder`, `getWallet`, `getOrder`) should target your backend proxy or use short-lived customer session tokens rather than bundling a long-lived `mx_live_*` key inside the client binary. For internal Partner/Admin Flutter tools, `MasterXeroClient` supports direct `X-API-Key` injection.

### 4.1 Class & Model Specification
```dart
class MasterXeroClient {
  final String baseUrl;
  final String? apiKey;

  MasterXeroClient({required this.baseUrl, this.apiKey});

  Future<List<XeroCategory>> getCategories();
  Future<XeroProductPage> getProducts({String? categoryId, int page = 1, int pageSize = 20});
  Future<XeroProductDetail> getProduct(String productId);
  Future<XeroProductPage> search(String query, {int page = 1, int pageSize = 12});
  Future<XeroQuote> getQuote(String productId, {int quantity = 1});
  Future<XeroOrderOutcome> createOrder(XeroOrderRequest request);
  Future<XeroOrder> getOrder(String orderId);
  Future<List<XeroOrder>> listOrders({int limit = 20});
  Future<XeroWalletResponse> getWallet({int limit = 10});
  Future<XeroStatsResponse> getStats();
}
```

---

## 5. MasterXero Python SDK (`masterxero`)

### 5.1 Class & Model Specification (Pydantic / Synchronous & Async)
```python
from dataclasses import dataclass
from typing import List, Optional, Dict, Any

@dataclass
class QuoteModel:
    product_id: str
    name: str
    plan_label: str
    unit_price: str
    quantity: int
    total_price: str
    currency: str
    in_stock: bool
    requires_email: bool

class MasterXeroClient:
    def __init__(self, base_url: str, api_key: str, timeout: float = 10.0) -> None: ...
    def get_categories(self) -> Dict[str, Any]: ...
    def get_products(self, category_id: Optional[str] = None, page: int = 1, page_size: int = 20) -> Dict[str, Any]: ...
    def get_product(self, product_id: str) -> Dict[str, Any]: ...
    def search(self, q: str, page: int = 1, page_size: int = 12) -> Dict[str, Any]: ...
    def get_quote(self, product_id: str, quantity: int = 1) -> QuoteModel: ...
    def create_order(
        self,
        product_id: str,
        quantity: int = 1,
        customer_email: Optional[str] = None,
        idempotency_key: Optional[str] = None,
        expected_unit_price: Optional[str] = None,
    ) -> Dict[str, Any]: ...
    def get_order(self, order_id: str) -> Dict[str, Any]: ...
    def list_orders(self, limit: int = 20) -> Dict[str, Any]: ...
    def get_wallet(self, limit: int = 10) -> Dict[str, Any]: ...
    def get_stats(self) -> Dict[str, Any]: ...
```

### 5.2 Usage Example
```python
from masterxero import MasterXeroClient

client = MasterXeroClient(
    base_url="https://api.masterxero.com",
    api_key="mx_live_8f4a9c2e1b7d6043a5e9c1d2f8b407e1",
)

quote = client.get_quote("sp_muse_1b", quantity=1)
if quote.in_stock:
    order = client.create_order(
        product_id="sp_muse_1b",
        quantity=1,
        expected_unit_price=quote.unit_price,
        idempotency_key="py_ord_2026_001",
    )
    print(order["order"]["orderId"], order["order"]["deliveredItems"])
```
