<?php
/**
 * MASTER XERO API V1 — Laravel Service Integration Kit
 * Uses Illuminate\Support\Facades\Http and Cache.
 * Covers: Authentication, Products, Search, Quotes, Order Creation, Wallet, and Order Tracking.
 */

namespace App\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use RuntimeException;

class MasterXeroService
{
    private string $baseUrl;
    private string $apiKey;

    public function __construct()
    {
        $this->baseUrl = rtrim(config('services.master_xero.url', 'https://masterxero-production.up.railway.app/api/v1'), '/');
        $this->apiKey  = config('services.master_xero.key', '');
    }

    // 1. Authenticated PendingRequest Builder
    private function client()
    {
        return Http::withHeaders([
            'Accept'    => 'application/json',
            'X-API-Key' => $this->apiKey,
        ])->baseUrl($this->baseUrl)->timeout(15);
    }

    // 2. Fetching Categories & Products (with 30s Storefront Cache)
    public function getCategories(): array
    {
        return Cache::remember('xero:categories', 30, function () {
            return $this->client()->get('/categories')->throw()->json();
        });
    }

    public function getProducts(?string $categoryId = null, int $page = 1, int $pageSize = 20): array
    {
        $cacheKey = "xero:products:{$categoryId}:{$page}:{$pageSize}";
        return Cache::remember($cacheKey, 30, function () use ($categoryId, $page, $pageSize) {
            return $this->client()->get('/products', array_filter([
                'categoryId' => $categoryId,
                'page'       => $page,
                'pageSize'   => $pageSize,
            ]))->throw()->json();
        });
    }

    public function getProduct(string $productId): array
    {
        return $this->client()->get("/product/{$productId}")->throw()->json();
    }

    // 3. Search Product Families
    public function search(string $query, int $page = 1, int $pageSize = 12): array
    {
        return $this->client()->get('/search', [
            'q'        => $query,
            'page'     => $page,
            'pageSize' => $pageSize,
        ])->throw()->json();
    }

    // 4. Live Quote
    public function getQuote(string $productId, int $quantity = 1): array
    {
        return $this->client()->get('/quote', [
            'productId' => $productId,
            'quantity'  => $quantity,
        ])->throw()->json();
    }

    // 5. Order Creation (Idempotent + Price Lock)
    public function createOrder(
        string $productId,
        int $quantity = 1,
        ?string $customerEmail = null,
        ?string $expectedUnitPrice = null,
        ?string $idempotencyKey = null
    ): array {
        $res = $this->client()->post('/order', array_filter([
            'productId'         => $productId,
            'quantity'          => $quantity,
            'customerEmail'     => $customerEmail,
            'expectedUnitPrice' => $expectedUnitPrice,
            'idempotencyKey'    => $idempotencyKey ?? ('laravel_' . Str::uuid()->toString()),
        ], fn($v) => $v !== null));

        $json = $res->json();
        if (!$res->successful() || !($json['ok'] ?? false)) {
            throw new RuntimeException($json['error'] ?? 'Order creation failed');
        }
        return $json;
    }

    // 6. Wallet Lookup & Partner Stats
    public function getWallet(int $limit = 10): array
    {
        return $this->client()->get('/wallet', ['limit' => $limit])->throw()->json();
    }

    public function getStats(): array
    {
        return $this->client()->get('/stats')->throw()->json();
    }

    // 7. Order Tracking & History
    public function getOrder(string $orderId): array
    {
        return $this->client()->get("/order/{$orderId}")->throw()->json();
    }

    public function listOrders(int $limit = 20): array
    {
        return $this->client()->get('/orders', ['limit' => $limit])->throw()->json();
    }
}
