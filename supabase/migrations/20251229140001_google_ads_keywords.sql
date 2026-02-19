-- Google Ads Keywords schema extension
-- Adds keyword-level metrics for accurate reporting
-- Keywords table (ad group criteria)
CREATE TABLE IF NOT EXISTS google_ads_api.keywords (
  id SERIAL PRIMARY KEY,
  keyword_id TEXT UNIQUE NOT NULL,
  campaign_id INTEGER REFERENCES google_ads_api.campaigns (id),
  ad_group_id TEXT,
  ad_group_name TEXT,
  keyword_text TEXT NOT NULL,
  match_type TEXT, -- EXACT, PHRASE, BROAD
  status TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Keyword metrics (daily aggregates)
CREATE TABLE IF NOT EXISTS google_ads_api.keyword_metrics (
  id SERIAL PRIMARY KEY,
  keyword_id INTEGER REFERENCES google_ads_api.keywords (id),
  date DATE NOT NULL,
  impressions INTEGER,
  clicks INTEGER,
  cost_micros BIGINT,
  conversions FLOAT,
  conversion_value FLOAT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (keyword_id, date)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_keywords_campaign ON google_ads_api.keywords (campaign_id);

CREATE INDEX IF NOT EXISTS idx_keyword_metrics_date ON google_ads_api.keyword_metrics (date);

CREATE INDEX IF NOT EXISTS idx_keyword_metrics_keyword_date ON google_ads_api.keyword_metrics (keyword_id, date);

-- RLS
ALTER TABLE google_ads_api.keywords ENABLE ROW LEVEL SECURITY;

ALTER TABLE google_ads_api.keyword_metrics ENABLE ROW LEVEL SECURITY;

-- RPC function to get top keywords for a customer
CREATE OR REPLACE FUNCTION google_ads_api.get_keywords (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '30 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE,
  p_limit INTEGER DEFAULT 20,
  p_order_by TEXT DEFAULT 'impressions' -- impressions, clicks, cost, conversions
) RETURNS TABLE (
  keyword_id TEXT,
  keyword_text TEXT,
  match_type TEXT,
  campaign_name TEXT,
  ad_group_name TEXT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions FLOAT,
  conversion_value FLOAT,
  ctr FLOAT,
  cpc_micros FLOAT,
  cpa_micros FLOAT
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    k.keyword_id,
    k.keyword_text,
    k.match_type,
    c.name as campaign_name,
    k.ad_group_name,
    COALESCE(SUM(m.impressions), 0)::BIGINT as impressions,
    COALESCE(SUM(m.clicks), 0)::BIGINT as clicks,
    COALESCE(SUM(m.cost_micros), 0)::BIGINT as cost_micros,
    COALESCE(SUM(m.conversions), 0) as conversions,
    COALESCE(SUM(m.conversion_value), 0) as conversion_value,
    CASE WHEN SUM(m.impressions) > 0
      THEN (SUM(m.clicks)::FLOAT / SUM(m.impressions)) * 100
      ELSE 0 END as ctr,
    CASE WHEN SUM(m.clicks) > 0
      THEN SUM(m.cost_micros)::FLOAT / SUM(m.clicks)
      ELSE 0 END as cpc_micros,
    CASE WHEN SUM(m.conversions) > 0
      THEN SUM(m.cost_micros)::FLOAT / SUM(m.conversions)
      ELSE 0 END as cpa_micros
  FROM google_ads_api.keywords k
  JOIN google_ads_api.campaigns c ON k.campaign_id = c.id
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  LEFT JOIN google_ads_api.keyword_metrics m
    ON m.keyword_id = k.id
    AND m.date BETWEEN p_start_date AND p_end_date
  WHERE a.customer_id = p_customer_id
  GROUP BY k.id, k.keyword_id, k.keyword_text, k.match_type, c.name, k.ad_group_name
  ORDER BY
    CASE p_order_by
      WHEN 'impressions' THEN COALESCE(SUM(m.impressions), 0)
      WHEN 'clicks' THEN COALESCE(SUM(m.clicks), 0)
      WHEN 'cost' THEN COALESCE(SUM(m.cost_micros), 0)
      WHEN 'conversions' THEN COALESCE(SUM(m.conversions), 0)::BIGINT
      ELSE COALESCE(SUM(m.impressions), 0)
    END DESC
  LIMIT p_limit;
END;
$$;

-- Public wrapper for PostgREST
CREATE OR REPLACE FUNCTION public.google_ads_get_keywords (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL,
  p_limit INTEGER DEFAULT 20,
  p_order_by TEXT DEFAULT 'impressions'
) RETURNS TABLE (
  keyword_id TEXT,
  keyword_text TEXT,
  match_type TEXT,
  campaign_name TEXT,
  ad_group_name TEXT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions FLOAT,
  conversion_value FLOAT,
  ctr FLOAT,
  cpc_micros FLOAT,
  cpa_micros FLOAT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
  SELECT * FROM google_ads_api.get_keywords(
    p_customer_id,
    COALESCE(p_start_date, (CURRENT_DATE - INTERVAL '30 days')::DATE),
    COALESCE(p_end_date, CURRENT_DATE),
    p_limit,
    p_order_by
  );
$$;

-- Upsert helper for keywords
CREATE OR REPLACE FUNCTION public.google_ads_upsert_keyword (
  p_keyword_id TEXT,
  p_campaign_id INTEGER,
  p_ad_group_id TEXT DEFAULT NULL,
  p_ad_group_name TEXT DEFAULT NULL,
  p_keyword_text TEXT DEFAULT NULL,
  p_match_type TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.keywords (keyword_id, campaign_id, ad_group_id, ad_group_name, keyword_text, match_type, status)
  VALUES (p_keyword_id, p_campaign_id, p_ad_group_id, p_ad_group_name, p_keyword_text, p_match_type, p_status)
  ON CONFLICT (keyword_id) DO UPDATE SET
    ad_group_id = EXCLUDED.ad_group_id,
    ad_group_name = EXCLUDED.ad_group_name,
    keyword_text = EXCLUDED.keyword_text,
    match_type = EXCLUDED.match_type,
    status = EXCLUDED.status,
    updated_at = NOW()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Upsert helper for keyword metrics
CREATE OR REPLACE FUNCTION public.google_ads_upsert_keyword_metric (
  p_keyword_id INTEGER,
  p_date DATE,
  p_impressions INTEGER DEFAULT NULL,
  p_clicks INTEGER DEFAULT NULL,
  p_cost_micros BIGINT DEFAULT NULL,
  p_conversions FLOAT DEFAULT NULL,
  p_conversion_value FLOAT DEFAULT NULL
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.keyword_metrics (keyword_id, date, impressions, clicks, cost_micros, conversions, conversion_value)
  VALUES (p_keyword_id, p_date, p_impressions, p_clicks, p_cost_micros, p_conversions, p_conversion_value)
  ON CONFLICT (keyword_id, date) DO UPDATE SET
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
COMMENT ON TABLE google_ads_api.keywords IS 'Keywords (ad group criteria) for campaigns';

COMMENT ON TABLE google_ads_api.keyword_metrics IS 'Daily keyword performance metrics';

COMMENT ON FUNCTION public.google_ads_get_keywords IS 'Get top keywords with metrics for a customer';
