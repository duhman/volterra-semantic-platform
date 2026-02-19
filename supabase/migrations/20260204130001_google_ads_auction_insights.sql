-- Google Ads Auction Insights
-- Competitor analysis via Auction Insights API
-- Shows who you're competing with in ad auctions and competitive metrics
-- ============================================================
-- TABLES
-- ============================================================
-- Master table: Competitor domains per campaign
CREATE TABLE IF NOT EXISTS google_ads_api.auction_insights (
  id SERIAL PRIMARY KEY,
  customer_id TEXT NOT NULL,
  campaign_id INTEGER REFERENCES google_ads_api.campaigns (id),
  -- Competitor identification
  display_domain TEXT NOT NULL, -- e.g., "competitor.com"
  is_you BOOLEAN DEFAULT FALSE, -- TRUE for your own domain (aggregated row)
  -- Tracking
  first_seen DATE DEFAULT CURRENT_DATE,
  last_seen DATE DEFAULT CURRENT_DATE,
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  -- Unique constraint for upserts
  UNIQUE (customer_id, campaign_id, display_domain)
);

-- Daily metrics table
CREATE TABLE IF NOT EXISTS google_ads_api.auction_insight_metrics (
  id SERIAL PRIMARY KEY,
  auction_insight_id INTEGER NOT NULL REFERENCES google_ads_api.auction_insights (id) ON DELETE CASCADE,
  date DATE NOT NULL,
  -- Auction metrics (all as percentages 0-1)
  impression_share NUMERIC(5, 4), -- What % of impressions you got
  overlap_rate NUMERIC(5, 4), -- How often competitor appeared in same auction
  position_above_rate NUMERIC(5, 4), -- How often competitor was above you
  top_of_page_rate NUMERIC(5, 4), -- Competitor's top-of-page rate
  abs_top_of_page_rate NUMERIC(5, 4), -- Competitor's absolute top rate
  outranking_share NUMERIC(5, 4), -- How often you outranked them
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  -- Unique constraint for upserts
  UNIQUE (auction_insight_id, date)
);

-- ============================================================
-- INDEXES
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_auction_insights_customer_campaign ON google_ads_api.auction_insights (customer_id, campaign_id);

CREATE INDEX IF NOT EXISTS idx_auction_insights_domain ON google_ads_api.auction_insights (display_domain);

CREATE INDEX IF NOT EXISTS idx_auction_insights_is_you ON google_ads_api.auction_insights (is_you)
WHERE
  is_you = TRUE;

CREATE INDEX IF NOT EXISTS idx_auction_insight_metrics_date ON google_ads_api.auction_insight_metrics (auction_insight_id, date);

CREATE INDEX IF NOT EXISTS idx_auction_insight_metrics_impression_share ON google_ads_api.auction_insight_metrics (impression_share DESC);

-- ============================================================
-- RLS
-- ============================================================
ALTER TABLE google_ads_api.auction_insights ENABLE ROW LEVEL SECURITY;

ALTER TABLE google_ads_api.auction_insight_metrics ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- UPSERT FUNCTIONS
-- ============================================================
-- Upsert auction insight master record
CREATE OR REPLACE FUNCTION public.google_ads_upsert_auction_insight (
  p_customer_id TEXT,
  p_campaign_id INTEGER,
  p_display_domain TEXT,
  p_is_you BOOLEAN DEFAULT FALSE,
  p_date DATE DEFAULT CURRENT_DATE
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.auction_insights (
    customer_id, campaign_id, display_domain, is_you, first_seen, last_seen
  )
  VALUES (
    p_customer_id, p_campaign_id, p_display_domain, p_is_you, p_date, p_date
  )
  ON CONFLICT (customer_id, campaign_id, display_domain) DO UPDATE SET
    is_you = EXCLUDED.is_you,
    last_seen = GREATEST(google_ads_api.auction_insights.last_seen, EXCLUDED.last_seen),
    updated_at = NOW()
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- Upsert daily auction insight metrics
CREATE OR REPLACE FUNCTION public.google_ads_upsert_auction_insight_metric (
  p_auction_insight_id INTEGER,
  p_date DATE,
  p_impression_share NUMERIC DEFAULT NULL,
  p_overlap_rate NUMERIC DEFAULT NULL,
  p_position_above_rate NUMERIC DEFAULT NULL,
  p_top_of_page_rate NUMERIC DEFAULT NULL,
  p_abs_top_of_page_rate NUMERIC DEFAULT NULL,
  p_outranking_share NUMERIC DEFAULT NULL
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.auction_insight_metrics (
    auction_insight_id, date,
    impression_share, overlap_rate, position_above_rate,
    top_of_page_rate, abs_top_of_page_rate, outranking_share
  )
  VALUES (
    p_auction_insight_id, p_date,
    p_impression_share, p_overlap_rate, p_position_above_rate,
    p_top_of_page_rate, p_abs_top_of_page_rate, p_outranking_share
  )
  ON CONFLICT (auction_insight_id, date) DO UPDATE SET
    impression_share = COALESCE(EXCLUDED.impression_share, google_ads_api.auction_insight_metrics.impression_share),
    overlap_rate = COALESCE(EXCLUDED.overlap_rate, google_ads_api.auction_insight_metrics.overlap_rate),
    position_above_rate = COALESCE(EXCLUDED.position_above_rate, google_ads_api.auction_insight_metrics.position_above_rate),
    top_of_page_rate = COALESCE(EXCLUDED.top_of_page_rate, google_ads_api.auction_insight_metrics.top_of_page_rate),
    abs_top_of_page_rate = COALESCE(EXCLUDED.abs_top_of_page_rate, google_ads_api.auction_insight_metrics.abs_top_of_page_rate),
    outranking_share = COALESCE(EXCLUDED.outranking_share, google_ads_api.auction_insight_metrics.outranking_share),
    updated_at = NOW()
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- ============================================================
-- QUERY FUNCTIONS
-- ============================================================
-- Get auction insights with aggregated metrics and trends
CREATE OR REPLACE FUNCTION public.google_ads_get_auction_insights (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL,
  p_exclude_self BOOLEAN DEFAULT TRUE,
  p_limit INTEGER DEFAULT 20
) RETURNS TABLE (
  display_domain TEXT,
  is_you BOOLEAN,
  first_seen DATE,
  last_seen DATE,
  days_competing INTEGER,
  -- Aggregated metrics (averages over period)
  avg_impression_share NUMERIC,
  avg_overlap_rate NUMERIC,
  avg_position_above_rate NUMERIC,
  avg_top_of_page_rate NUMERIC,
  avg_abs_top_of_page_rate NUMERIC,
  avg_outranking_share NUMERIC,
  -- Trends (first half vs second half of period)
  impression_share_trend TEXT,
  overlap_trend TEXT,
  position_above_trend TEXT
) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_start_date DATE := COALESCE(p_start_date, CURRENT_DATE - INTERVAL '30 days');
  v_end_date DATE := COALESCE(p_end_date, CURRENT_DATE);
  v_midpoint DATE := v_start_date + ((v_end_date - v_start_date) / 2);
BEGIN
  RETURN QUERY
  WITH metrics AS (
    SELECT
      ai.display_domain,
      ai.is_you,
      ai.first_seen,
      ai.last_seen,
      aim.date,
      aim.impression_share,
      aim.overlap_rate,
      aim.position_above_rate,
      aim.top_of_page_rate,
      aim.abs_top_of_page_rate,
      aim.outranking_share
    FROM google_ads_api.auction_insights ai
    JOIN google_ads_api.auction_insight_metrics aim ON ai.id = aim.auction_insight_id
    WHERE ai.customer_id = p_customer_id
      AND aim.date BETWEEN v_start_date AND v_end_date
      AND (NOT p_exclude_self OR ai.is_you = FALSE)
  ),
  aggregated AS (
    SELECT
      m.display_domain,
      m.is_you,
      m.first_seen,
      m.last_seen,
      COUNT(DISTINCT m.date)::INTEGER as days_competing,
      AVG(m.impression_share) as avg_impression_share,
      AVG(m.overlap_rate) as avg_overlap_rate,
      AVG(m.position_above_rate) as avg_position_above_rate,
      AVG(m.top_of_page_rate) as avg_top_of_page_rate,
      AVG(m.abs_top_of_page_rate) as avg_abs_top_of_page_rate,
      AVG(m.outranking_share) as avg_outranking_share,
      -- First half averages for trends
      AVG(CASE WHEN m.date < v_midpoint THEN m.impression_share END) as first_half_impression_share,
      AVG(CASE WHEN m.date >= v_midpoint THEN m.impression_share END) as second_half_impression_share,
      AVG(CASE WHEN m.date < v_midpoint THEN m.overlap_rate END) as first_half_overlap,
      AVG(CASE WHEN m.date >= v_midpoint THEN m.overlap_rate END) as second_half_overlap,
      AVG(CASE WHEN m.date < v_midpoint THEN m.position_above_rate END) as first_half_position_above,
      AVG(CASE WHEN m.date >= v_midpoint THEN m.position_above_rate END) as second_half_position_above
    FROM metrics m
    GROUP BY m.display_domain, m.is_you, m.first_seen, m.last_seen
  )
  SELECT
    a.display_domain,
    a.is_you,
    a.first_seen,
    a.last_seen,
    a.days_competing,
    ROUND(a.avg_impression_share, 4) as avg_impression_share,
    ROUND(a.avg_overlap_rate, 4) as avg_overlap_rate,
    ROUND(a.avg_position_above_rate, 4) as avg_position_above_rate,
    ROUND(a.avg_top_of_page_rate, 4) as avg_top_of_page_rate,
    ROUND(a.avg_abs_top_of_page_rate, 4) as avg_abs_top_of_page_rate,
    ROUND(a.avg_outranking_share, 4) as avg_outranking_share,
    -- Trends: up if second half > first half + 5%, down if < -5%, stable otherwise
    CASE
      WHEN a.second_half_impression_share - a.first_half_impression_share > 0.05 THEN 'up'
      WHEN a.second_half_impression_share - a.first_half_impression_share < -0.05 THEN 'down'
      ELSE 'stable'
    END as impression_share_trend,
    CASE
      WHEN a.second_half_overlap - a.first_half_overlap > 0.05 THEN 'up'
      WHEN a.second_half_overlap - a.first_half_overlap < -0.05 THEN 'down'
      ELSE 'stable'
    END as overlap_trend,
    CASE
      WHEN a.second_half_position_above - a.first_half_position_above > 0.05 THEN 'up'
      WHEN a.second_half_position_above - a.first_half_position_above < -0.05 THEN 'down'
      ELSE 'stable'
    END as position_above_trend
  FROM aggregated a
  ORDER BY a.avg_impression_share DESC NULLS LAST
  LIMIT p_limit;
END;
$$;

-- Compare head-to-head with a specific competitor
CREATE OR REPLACE FUNCTION public.google_ads_compare_competitors (
  p_customer_id TEXT,
  p_competitor_domain TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL
) RETURNS TABLE (
  date DATE,
  -- Your metrics
  your_impression_share NUMERIC,
  your_top_of_page_rate NUMERIC,
  your_abs_top_of_page_rate NUMERIC,
  -- Competitor metrics
  competitor_impression_share NUMERIC,
  competitor_top_of_page_rate NUMERIC,
  competitor_abs_top_of_page_rate NUMERIC,
  -- Head-to-head
  overlap_rate NUMERIC,
  position_above_rate NUMERIC,
  outranking_share NUMERIC,
  -- Calculated advantage
  impression_share_gap NUMERIC,
  you_winning BOOLEAN
) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_start_date DATE := COALESCE(p_start_date, CURRENT_DATE - INTERVAL '30 days');
  v_end_date DATE := COALESCE(p_end_date, CURRENT_DATE);
BEGIN
  RETURN QUERY
  WITH your_metrics AS (
    SELECT
      aim.date,
      aim.impression_share,
      aim.top_of_page_rate,
      aim.abs_top_of_page_rate
    FROM google_ads_api.auction_insights ai
    JOIN google_ads_api.auction_insight_metrics aim ON ai.id = aim.auction_insight_id
    WHERE ai.customer_id = p_customer_id
      AND ai.is_you = TRUE
      AND aim.date BETWEEN v_start_date AND v_end_date
  ),
  competitor_metrics AS (
    SELECT
      aim.date,
      aim.impression_share,
      aim.overlap_rate,
      aim.position_above_rate,
      aim.top_of_page_rate,
      aim.abs_top_of_page_rate,
      aim.outranking_share
    FROM google_ads_api.auction_insights ai
    JOIN google_ads_api.auction_insight_metrics aim ON ai.id = aim.auction_insight_id
    WHERE ai.customer_id = p_customer_id
      AND LOWER(ai.display_domain) = LOWER(p_competitor_domain)
      AND aim.date BETWEEN v_start_date AND v_end_date
  )
  SELECT
    COALESCE(y.date, c.date) as date,
    ROUND(y.impression_share, 4) as your_impression_share,
    ROUND(y.top_of_page_rate, 4) as your_top_of_page_rate,
    ROUND(y.abs_top_of_page_rate, 4) as your_abs_top_of_page_rate,
    ROUND(c.impression_share, 4) as competitor_impression_share,
    ROUND(c.top_of_page_rate, 4) as competitor_top_of_page_rate,
    ROUND(c.abs_top_of_page_rate, 4) as competitor_abs_top_of_page_rate,
    ROUND(c.overlap_rate, 4) as overlap_rate,
    ROUND(c.position_above_rate, 4) as position_above_rate,
    ROUND(c.outranking_share, 4) as outranking_share,
    ROUND(y.impression_share - c.impression_share, 4) as impression_share_gap,
    (c.outranking_share < 0.5) as you_winning
  FROM your_metrics y
  FULL OUTER JOIN competitor_metrics c ON y.date = c.date
  ORDER BY COALESCE(y.date, c.date);
END;
$$;

-- ============================================================
-- COMMENTS
-- ============================================================
COMMENT ON TABLE google_ads_api.auction_insights IS 'Competitor domains appearing in the same auctions. Each row is a unique customer+campaign+domain combination.';

COMMENT ON TABLE google_ads_api.auction_insight_metrics IS 'Daily metrics for auction insight competitors including impression share, overlap rate, and position metrics.';

COMMENT ON FUNCTION public.google_ads_upsert_auction_insight IS 'Insert or update auction insight competitor record';

COMMENT ON FUNCTION public.google_ads_upsert_auction_insight_metric IS 'Insert or update daily auction insight metrics';

COMMENT ON FUNCTION public.google_ads_get_auction_insights IS 'Get competitors with aggregated metrics and trends for a date range';

COMMENT ON FUNCTION public.google_ads_compare_competitors IS 'Head-to-head comparison with a specific competitor over time';
