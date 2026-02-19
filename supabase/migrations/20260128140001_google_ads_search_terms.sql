-- Google Ads Search Terms schema extension
-- Adds search term data for negative keyword analysis and query insights
-- Search terms table (actual queries that triggered ads)
CREATE TABLE IF NOT EXISTS google_ads_api.search_terms (
  id SERIAL PRIMARY KEY,
  customer_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  ad_group_id TEXT NOT NULL,
  keyword_id TEXT,
  search_term TEXT NOT NULL,
  query_match_type TEXT, -- EXACT, PHRASE, BROAD, etc.
  date DATE NOT NULL,
  impressions INTEGER DEFAULT 0,
  clicks INTEGER DEFAULT 0,
  cost_micros BIGINT DEFAULT 0,
  conversions FLOAT DEFAULT 0,
  conversion_value FLOAT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (
    customer_id,
    campaign_id,
    ad_group_id,
    search_term,
    date
  )
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_search_terms_customer_date ON google_ads_api.search_terms (customer_id, date);

CREATE INDEX IF NOT EXISTS idx_search_terms_impressions ON google_ads_api.search_terms (impressions DESC);

CREATE INDEX IF NOT EXISTS idx_search_terms_campaign ON google_ads_api.search_terms (campaign_id);

-- RLS
ALTER TABLE google_ads_api.search_terms ENABLE ROW LEVEL SECURITY;

-- RPC function to get search terms with aggregated metrics
CREATE OR REPLACE FUNCTION google_ads_api.get_search_terms (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '7 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE,
  p_min_impressions INTEGER DEFAULT 10,
  p_limit INTEGER DEFAULT 50,
  p_order_by TEXT DEFAULT 'impressions' -- impressions, clicks, cost, conversions
) RETURNS TABLE (
  search_term TEXT,
  query_match_type TEXT,
  campaign_id TEXT,
  ad_group_id TEXT,
  keyword_id TEXT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions FLOAT,
  conversion_value FLOAT,
  ctr FLOAT,
  cpc_micros BIGINT
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    st.search_term,
    st.query_match_type,
    st.campaign_id,
    st.ad_group_id,
    st.keyword_id,
    SUM(st.impressions)::BIGINT as impressions,
    SUM(st.clicks)::BIGINT as clicks,
    SUM(st.cost_micros)::BIGINT as cost_micros,
    SUM(st.conversions) as conversions,
    SUM(st.conversion_value) as conversion_value,
    CASE WHEN SUM(st.impressions) > 0
      THEN (SUM(st.clicks)::FLOAT / SUM(st.impressions) * 100)
      ELSE 0 END as ctr,
    CASE WHEN SUM(st.clicks) > 0
      THEN (SUM(st.cost_micros) / SUM(st.clicks))::BIGINT
      ELSE 0 END as cpc_micros
  FROM google_ads_api.search_terms st
  WHERE st.customer_id = p_customer_id
    AND st.date BETWEEN p_start_date AND p_end_date
  GROUP BY st.search_term, st.query_match_type, st.campaign_id, st.ad_group_id, st.keyword_id
  HAVING SUM(st.impressions) >= p_min_impressions
  ORDER BY
    CASE p_order_by
      WHEN 'impressions' THEN SUM(st.impressions)
      WHEN 'clicks' THEN SUM(st.clicks)
      WHEN 'cost' THEN SUM(st.cost_micros)
      WHEN 'conversions' THEN SUM(st.conversions)::BIGINT
      ELSE SUM(st.impressions)
    END DESC
  LIMIT p_limit;
END;
$$;

-- RPC function for period comparison (MoM/YoY analysis)
CREATE OR REPLACE FUNCTION google_ads_api.compare_periods (
  p_customer_id TEXT,
  p_period1_start DATE,
  p_period1_end DATE,
  p_period2_start DATE,
  p_period2_end DATE
) RETURNS TABLE (
  metric TEXT,
  period1_value FLOAT,
  period2_value FLOAT,
  change_absolute FLOAT,
  change_percent FLOAT,
  trend TEXT
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  p1_impressions BIGINT;
  p1_clicks BIGINT;
  p1_cost_micros BIGINT;
  p1_conversions FLOAT;
  p1_conversion_value FLOAT;
  p2_impressions BIGINT;
  p2_clicks BIGINT;
  p2_cost_micros BIGINT;
  p2_conversions FLOAT;
  p2_conversion_value FLOAT;
BEGIN
  -- Get period 1 totals
  SELECT
    COALESCE(SUM(m.impressions), 0),
    COALESCE(SUM(m.clicks), 0),
    COALESCE(SUM(m.cost_micros), 0),
    COALESCE(SUM(m.conversions), 0),
    COALESCE(SUM(m.conversion_value), 0)
  INTO p1_impressions, p1_clicks, p1_cost_micros, p1_conversions, p1_conversion_value
  FROM google_ads_api.campaign_metrics m
  JOIN google_ads_api.campaigns c ON m.campaign_id = c.id
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  WHERE a.customer_id = p_customer_id
    AND m.date BETWEEN p_period1_start AND p_period1_end;

  -- Get period 2 totals
  SELECT
    COALESCE(SUM(m.impressions), 0),
    COALESCE(SUM(m.clicks), 0),
    COALESCE(SUM(m.cost_micros), 0),
    COALESCE(SUM(m.conversions), 0),
    COALESCE(SUM(m.conversion_value), 0)
  INTO p2_impressions, p2_clicks, p2_cost_micros, p2_conversions, p2_conversion_value
  FROM google_ads_api.campaign_metrics m
  JOIN google_ads_api.campaigns c ON m.campaign_id = c.id
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  WHERE a.customer_id = p_customer_id
    AND m.date BETWEEN p_period2_start AND p_period2_end;

  -- Return comparison rows
  RETURN QUERY
  SELECT * FROM (
    VALUES
      ('impressions',
        p1_impressions::FLOAT,
        p2_impressions::FLOAT,
        (p1_impressions - p2_impressions)::FLOAT,
        CASE WHEN p2_impressions > 0 THEN ((p1_impressions - p2_impressions)::FLOAT / p2_impressions * 100) ELSE NULL END,
        CASE WHEN p1_impressions > p2_impressions THEN 'up' WHEN p1_impressions < p2_impressions THEN 'down' ELSE 'flat' END),
      ('clicks',
        p1_clicks::FLOAT,
        p2_clicks::FLOAT,
        (p1_clicks - p2_clicks)::FLOAT,
        CASE WHEN p2_clicks > 0 THEN ((p1_clicks - p2_clicks)::FLOAT / p2_clicks * 100) ELSE NULL END,
        CASE WHEN p1_clicks > p2_clicks THEN 'up' WHEN p1_clicks < p2_clicks THEN 'down' ELSE 'flat' END),
      ('cost',
        (p1_cost_micros / 1000000.0),
        (p2_cost_micros / 1000000.0),
        ((p1_cost_micros - p2_cost_micros) / 1000000.0),
        CASE WHEN p2_cost_micros > 0 THEN ((p1_cost_micros - p2_cost_micros)::FLOAT / p2_cost_micros * 100) ELSE NULL END,
        CASE WHEN p1_cost_micros > p2_cost_micros THEN 'up' WHEN p1_cost_micros < p2_cost_micros THEN 'down' ELSE 'flat' END),
      ('conversions',
        p1_conversions,
        p2_conversions,
        (p1_conversions - p2_conversions),
        CASE WHEN p2_conversions > 0 THEN ((p1_conversions - p2_conversions) / p2_conversions * 100) ELSE NULL END,
        CASE WHEN p1_conversions > p2_conversions THEN 'up' WHEN p1_conversions < p2_conversions THEN 'down' ELSE 'flat' END),
      ('conversion_value',
        p1_conversion_value,
        p2_conversion_value,
        (p1_conversion_value - p2_conversion_value),
        CASE WHEN p2_conversion_value > 0 THEN ((p1_conversion_value - p2_conversion_value) / p2_conversion_value * 100) ELSE NULL END,
        CASE WHEN p1_conversion_value > p2_conversion_value THEN 'up' WHEN p1_conversion_value < p2_conversion_value THEN 'down' ELSE 'flat' END),
      ('ctr',
        CASE WHEN p1_impressions > 0 THEN (p1_clicks::FLOAT / p1_impressions * 100) ELSE 0 END,
        CASE WHEN p2_impressions > 0 THEN (p2_clicks::FLOAT / p2_impressions * 100) ELSE 0 END,
        NULL::FLOAT,
        NULL::FLOAT,
        CASE
          WHEN p1_impressions > 0 AND p2_impressions > 0 THEN
            CASE
              WHEN (p1_clicks::FLOAT / p1_impressions) > (p2_clicks::FLOAT / p2_impressions) THEN 'up'
              WHEN (p1_clicks::FLOAT / p1_impressions) < (p2_clicks::FLOAT / p2_impressions) THEN 'down'
              ELSE 'flat'
            END
          ELSE 'flat'
        END),
      ('cpc',
        CASE WHEN p1_clicks > 0 THEN (p1_cost_micros::FLOAT / p1_clicks / 1000000.0) ELSE 0 END,
        CASE WHEN p2_clicks > 0 THEN (p2_cost_micros::FLOAT / p2_clicks / 1000000.0) ELSE 0 END,
        NULL::FLOAT,
        NULL::FLOAT,
        CASE
          WHEN p1_clicks > 0 AND p2_clicks > 0 THEN
            CASE
              WHEN (p1_cost_micros::FLOAT / p1_clicks) > (p2_cost_micros::FLOAT / p2_clicks) THEN 'up'
              WHEN (p1_cost_micros::FLOAT / p1_clicks) < (p2_cost_micros::FLOAT / p2_clicks) THEN 'down'
              ELSE 'flat'
            END
          ELSE 'flat'
        END),
      ('roas',
        CASE WHEN p1_cost_micros > 0 THEN (p1_conversion_value * 1000000.0 / p1_cost_micros) ELSE 0 END,
        CASE WHEN p2_cost_micros > 0 THEN (p2_conversion_value * 1000000.0 / p2_cost_micros) ELSE 0 END,
        NULL::FLOAT,
        NULL::FLOAT,
        CASE
          WHEN p1_cost_micros > 0 AND p2_cost_micros > 0 THEN
            CASE
              WHEN (p1_conversion_value / p1_cost_micros) > (p2_conversion_value / p2_cost_micros) THEN 'up'
              WHEN (p1_conversion_value / p1_cost_micros) < (p2_conversion_value / p2_cost_micros) THEN 'down'
              ELSE 'flat'
            END
          ELSE 'flat'
        END)
  ) AS t(metric, period1_value, period2_value, change_absolute, change_percent, trend);
END;
$$;

-- Public wrapper for get_search_terms
CREATE OR REPLACE FUNCTION public.google_ads_get_search_terms (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL,
  p_min_impressions INTEGER DEFAULT 10,
  p_limit INTEGER DEFAULT 50,
  p_order_by TEXT DEFAULT 'impressions'
) RETURNS TABLE (
  search_term TEXT,
  query_match_type TEXT,
  campaign_id TEXT,
  ad_group_id TEXT,
  keyword_id TEXT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions FLOAT,
  conversion_value FLOAT,
  ctr FLOAT,
  cpc_micros BIGINT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
  SELECT * FROM google_ads_api.get_search_terms(
    p_customer_id,
    COALESCE(p_start_date, (CURRENT_DATE - INTERVAL '7 days')::DATE),
    COALESCE(p_end_date, CURRENT_DATE),
    p_min_impressions,
    p_limit,
    p_order_by
  );
$$;

-- Public wrapper for compare_periods
CREATE OR REPLACE FUNCTION public.google_ads_compare_periods (
  p_customer_id TEXT,
  p_period1_start DATE,
  p_period1_end DATE,
  p_period2_start DATE,
  p_period2_end DATE
) RETURNS TABLE (
  metric TEXT,
  period1_value FLOAT,
  period2_value FLOAT,
  change_absolute FLOAT,
  change_percent FLOAT,
  trend TEXT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
  SELECT * FROM google_ads_api.compare_periods(
    p_customer_id,
    p_period1_start,
    p_period1_end,
    p_period2_start,
    p_period2_end
  );
$$;

-- Upsert helper for search terms
CREATE OR REPLACE FUNCTION public.google_ads_upsert_search_term (
  p_customer_id TEXT,
  p_campaign_id TEXT,
  p_ad_group_id TEXT,
  p_keyword_id TEXT,
  p_search_term TEXT,
  p_query_match_type TEXT,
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
  INSERT INTO google_ads_api.search_terms (
    customer_id, campaign_id, ad_group_id, keyword_id,
    search_term, query_match_type, date,
    impressions, clicks, cost_micros, conversions, conversion_value
  )
  VALUES (
    p_customer_id, p_campaign_id, p_ad_group_id, p_keyword_id,
    p_search_term, p_query_match_type, p_date,
    p_impressions, p_clicks, p_cost_micros, p_conversions, p_conversion_value
  )
  ON CONFLICT (customer_id, campaign_id, ad_group_id, search_term, date) DO UPDATE SET
    keyword_id = EXCLUDED.keyword_id,
    query_match_type = EXCLUDED.query_match_type,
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
COMMENT ON TABLE google_ads_api.search_terms IS 'Search terms (actual queries) that triggered ads';

COMMENT ON FUNCTION google_ads_api.get_search_terms IS 'Get search terms with aggregated metrics for negative keyword analysis';

COMMENT ON FUNCTION google_ads_api.compare_periods IS 'Compare two date periods for MoM/YoY analysis';

COMMENT ON FUNCTION public.google_ads_get_search_terms IS 'Public wrapper for search terms query';

COMMENT ON FUNCTION public.google_ads_compare_periods IS 'Public wrapper for period comparison';

COMMENT ON FUNCTION public.google_ads_upsert_search_term IS 'Insert or update search term data';
