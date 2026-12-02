<?php
/**
 * MASTER XERO API V1 — PHP 8+ Integration Kit
 * Covers: Authentication, Fetching Products & Categories, Search, Quotes,
 * Order Creation, Wallet Lookup, and Order Tracking.
 */

class MasterXeroClient
{
    private string $baseUrl;
    private string $apiKey;

    public function __construct(string $baseUrl, string $apiKey)
    {
        $this->baseUrl = rtrim($baseUrl, '/');
        $this->apiKey  = trim($apiKey);
    }

    // 1. Authenticated HTTP Request Helper
    private function request(string $method, string $path, ?array $body = null): array
    {
        $ch = curl_init($this->baseUrl . $path);
        $headers = [
            'Accept: application/json',
            'Content-Type: application/json',
            'X-API-Key: ' . $this->apiKey,
        ];

        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST  => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER     => $headers,
            CURLOPT_TIMEOUT        => 15,
        ]);

        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
        }

        $raw  = curl_exec($ch);
        $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        $data = json_decode((string)$raw, true) ?? [];
        if ($code >= 400 || ($data['ok'] ?? false) === false) {
            throw new RuntimeException('MASTER XERO API Error (' . $code . '): ' . ($data['error'] ?? 'Unknown error'));
        }
        return $data;
    }

    // 2. Fetching Categories, Product Families & Single Product
    public function getCategories(): array
    {
        return $this->request('GET', '/categories');
    }

    public function getProducts(?string $categoryId = null, int $page = 1, int $pageSize = 20): array
    {
        $qs = http_build_query(array_filter([
            'categoryId' => $categoryId,
            'page'       => $page,
            'pageSize'   => $pageSize,
        ]));
        return $this->request('GET', '/products?' . $qs);
    }

    public function getProduct(string $productId): array
    {
        return $this->request('GET', '/product/' . rawurlencode($productId));
    }

    // 3. Search Product Families
    public function search(string $keyword, int $page = 1, int $pageSize = 12): array
    {
        $qs = http_build_query(['q' => $keyword, 'page' => $page, 'pageSize' => $pageSize]);
        return $this->request('GET', '/search?' . $qs);
    }

    // 4. Live Quote
    public function getQuote(string $productId, int $quantity = 1): array
    {
        $qs = http_build_query(['productId' => $productId, 'quantity' => $quantity]);
        return $this->request('GET', '/quote?' . $qs);
    }

    // 5. Order Creation (Idempotent)
    public function createOrder(
        string $productId,
        int $quantity = 1,
        ?string $idempotencyKey = null,
        ?string $expectedUnitPrice = null,
        ?string $customerEmail = null
    ): array {
        return $this->request('POST', '/order', array_filter([
            'productId'         => $productId,
            'quantity'          => $quantity,
            'idempotencyKey'    => $idempotencyKey ?? ('php_ord_' . bin2hex(random_bytes(8))),
            'expectedUnitPrice' => $expectedUnitPrice,
            'customerEmail'     => $customerEmail,
        ], fn($v) => $v !== null));
    }

    // 6. Wallet Lookup & Stats
    public function getWallet(int $limit = 10): array
    {
        return $this->request('GET', '/wallet?limit=' . $limit);
    }

    public function getStats(): array
    {
        return $this->request('GET', '/stats');
    }

    // 7. Order Tracking & History
    public function getOrder(string $orderId): array
    {
        return $this->request('GET', '/order/' . rawurlencode($orderId));
    }

    public function listOrders(int $limit = 20): array
    {
        return $this->request('GET', '/orders?limit=' . $limit);
    }
}
