-- Google Ads Asset-Level Performance Metrics
-- Stores per-headline/description performance from ad_group_ad_asset_view
-- IMPORTANT: Full asset-level metrics only available for dates >= 2025-06-05
-- See: https://support.google.com/google-ads/answer/9564897
-- Table for individual asset (headline/description) metrics
CREATE TABLE IF NOT EXISTS google_ads_api.asset_metrics (
  id SERIAL PRIMARY KEY,
  customer_id TEXT NOT NULL,
  campaign_id INTEGER REFERENCES google_ads_api.campaigns (id),
  ad_group_id INTEGER REFERENCES google_ads_api.ad_groups (id),
  ad_id INTEGER REFERENCES google_ads_api.ads (id),
  -- Asset identification
  asset_id TEXT NOT NULL,
  field_type TEXT NOT NULL CHECK (field_type IN ('HEADLINE', 'DESCRIPTION')),
  asset_text TEXT NOT NULL,
  pinned_position INTEGER, -- 1, 2, 3 or NULL if not pinned
  -- Daily metrics
  date DATE NOT NULL,
  impressions INTEGER DEFAULT 0,
  clicks INTEGER DEFAULT 0,
  cost_micros BIGINT DEFAULT 0,
  conversions NUMERIC(12, 2) DEFAULT 0,
  conversion_value NUMERIC(12, 2) DEFAULT 0,
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  -- Unique constraint for upserts
  UNIQUE (ad_id, asset_id, date)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_asset_metrics_ad_date ON google_ads_api.asset_metrics (ad_id, date);

CREATE INDEX IF NOT EXISTS idx_asset_metrics_customer_date ON google_ads_api.asset_metrics (customer_id, date);

CREATE INDEX IF NOT EXISTS idx_asset_metrics_field_type ON google_ads_api.asset_metrics (field_type, date);

CREATE INDEX IF NOT EXISTS idx_asset_metrics_text ON google_ads_api.asset_metrics (asset_text);

-- Enable RLS
ALTER TABLE google_ads_api.asset_metrics ENABLE ROW LEVEL SECURITY;

-- Upsert helper function
CREATE OR REPLACE FUNCTION public.google_ads_upsert_asset_metric (
  p_customer_id TEXT,
  p_campaign_id INTEGER,
  p_ad_group_id INTEGER,
  p_ad_id INTEGER,
  p_asset_id TEXT,
  p_field_type TEXT,
  p_asset_text TEXT,
  p_pinned_position INTEGER DEFAULT NULL,
  p_date DATE DEFAULT CURRENT_DATE,
  p_impressions INTEGER DEFAULT 0,
  p_clicks INTEGER DEFAULT 0,
  p_cost_micros BIGINT DEFAULT 0,
  p_conversions NUMERIC DEFAULT 0,
  p_conversion_value NUMERIC DEFAULT 0
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.asset_metrics (
    customer_id, campaign_id, ad_group_id, ad_id,
    asset_id, field_type, asset_text, pinned_position,
    date, impressions, clicks, cost_micros, conversions, conversion_value
  )
  VALUES (
    p_customer_id, p_campaign_id, p_ad_group_id, p_ad_id,
    p_asset_id, p_field_type, p_asset_text, p_pinned_position,
    p_date, p_impressions, p_clicks, p_cost_micros, p_conversions, p_conversion_value
  )
  ON CONFLICT (ad_id, asset_id, date) DO UPDATE SET
    customer_id = EXCLUDED.customer_id,
    campaign_id = EXCLUDED.campaign_id,
    ad_group_id = EXCLUDED.ad_group_id,
    field_type = EXCLUDED.field_type,
    asset_text = EXCLUDED.asset_text,
    pinned_position = EXCLUDED.pinned_position,
    impressions = EXCLUDED.impressions,
    clicks = EXCLUDED.clicks,
    cost_micros = EXCLUDED.cost_micros,
    conversions = EXCLUDED.conversions,
    conversion_value = EXCLUDED.conversion_value,
    updated_at = NOW()
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- Comments
COMMENT ON TABLE google_ads_api.asset_metrics IS 'Per-headline/description performance metrics from ad_group_ad_asset_view. Data available from June 5, 2025 onwards.';

COMMENT ON FUNCTION public.google_ads_upsert_asset_metric IS 'Upsert asset-level metrics for RSA headlines and descriptions';
