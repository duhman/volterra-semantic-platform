-- Google Ads Ad Metrics table
-- Daily performance metrics for individual ads
CREATE TABLE IF NOT EXISTS google_ads_api.ad_metrics (
  id SERIAL PRIMARY KEY,
  ad_id INTEGER REFERENCES google_ads_api.ads (id),
  date DATE NOT NULL,
  impressions INTEGER DEFAULT 0,
  clicks INTEGER DEFAULT 0,
  cost_micros BIGINT DEFAULT 0,
  conversions FLOAT DEFAULT 0,
  conversion_value FLOAT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (ad_id, date)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_ad_metrics_date ON google_ads_api.ad_metrics (date);

CREATE INDEX IF NOT EXISTS idx_ad_metrics_ad_date ON google_ads_api.ad_metrics (ad_id, date);

-- RLS
ALTER TABLE google_ads_api.ad_metrics ENABLE ROW LEVEL SECURITY;

-- Upsert helper
CREATE OR REPLACE FUNCTION public.google_ads_upsert_ad_metric (
  p_ad_id INTEGER,
  p_date DATE,
  p_impressions INTEGER DEFAULT 0,
  p_clicks INTEGER DEFAULT 0,
  p_cost_micros BIGINT DEFAULT 0,
  p_conversions FLOAT DEFAULT 0,
  p_conversion_value FLOAT DEFAULT 0
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.ad_metrics (
    ad_id, date, impressions, clicks, cost_micros,
    conversions, conversion_value
  )
  VALUES (
    p_ad_id, p_date, p_impressions, p_clicks, p_cost_micros,
    p_conversions, p_conversion_value
  )
  ON CONFLICT (ad_id, date) DO UPDATE SET
    impressions = EXCLUDED.impressions,
    clicks = EXCLUDED.clicks,
    cost_micros = EXCLUDED.cost_micros,
    conversions = EXCLUDED.conversions,
    conversion_value = EXCLUDED.conversion_value
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Comments
COMMENT ON TABLE google_ads_api.ad_metrics IS 'Daily ad performance metrics';

COMMENT ON FUNCTION public.google_ads_upsert_ad_metric IS 'Insert or update ad metric';
