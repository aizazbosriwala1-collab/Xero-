-- ==============================================================================
-- 012_partner_api_schema_sync.sql:
-- Reconciles api_clients and product_overrides columns for databases that
-- applied version 11 (011_master_xero_v3.sql) prior to Partner API & Smart Pricing.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS api_clients (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    key_hash VARCHAR(128) UNIQUE NOT NULL,
    key_prefix VARCHAR(32),
    user_id VARCHAR(64) NOT NULL,
    scopes VARCHAR(255) NOT NULL DEFAULT 'read,order,wallet,stats',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    rate_limit_per_min INT NOT NULL DEFAULT 120,
    requests_today INT NOT NULL DEFAULT 0,
    total_requests INT NOT NULL DEFAULT 0,
    orders_today INT NOT NULL DEFAULT 0,
    total_orders INT NOT NULL DEFAULT 0,
    revenue_today_usdt NUMERIC(18, 4) NOT NULL DEFAULT 0,
    total_revenue_usdt NUMERIC(18, 4) NOT NULL DEFAULT 0,
    metrics_day VARCHAR(16),
    rotated_at TIMESTAMP,
    revoked_at TIMESTAMP,
    last_used_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS key_prefix VARCHAR(32);
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS rate_limit_per_min INT NOT NULL DEFAULT 120;
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS requests_today INT NOT NULL DEFAULT 0;
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS total_requests INT NOT NULL DEFAULT 0;
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS orders_today INT NOT NULL DEFAULT 0;
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS total_orders INT NOT NULL DEFAULT 0;
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS revenue_today_usdt NUMERIC(18, 4) NOT NULL DEFAULT 0;
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS total_revenue_usdt NUMERIC(18, 4) NOT NULL DEFAULT 0;
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS metrics_day VARCHAR(16);
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS rotated_at TIMESTAMP;
ALTER TABLE api_clients ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMP;

ALTER TABLE product_overrides ADD COLUMN IF NOT EXISTS family_id VARCHAR(64);
ALTER TABLE product_overrides ADD COLUMN IF NOT EXISTS plan_label VARCHAR(128);
ALTER TABLE product_overrides ADD COLUMN IF NOT EXISTS tier_badge VARCHAR(16);
ALTER TABLE product_overrides ADD COLUMN IF NOT EXISTS plan_sort_order INT;
ALTER TABLE product_overrides ADD COLUMN IF NOT EXISTS pricing_mode VARCHAR(24);
ALTER TABLE product_overrides ADD COLUMN IF NOT EXISTS dynamic_adjustment NUMERIC(18, 4);
ALTER TABLE product_overrides ADD COLUMN IF NOT EXISTS is_frozen BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE product_overrides ADD COLUMN IF NOT EXISTS frozen_reason TEXT;
ALTER TABLE product_overrides ADD COLUMN IF NOT EXISTS last_known_cost NUMERIC(18, 4);
