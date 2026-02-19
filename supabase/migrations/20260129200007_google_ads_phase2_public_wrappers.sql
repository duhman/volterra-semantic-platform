-- Google Ads Phase 2 Public Wrapper Functions
-- SECURITY DEFINER wrappers for PostgREST access
-- 1. Public wrapper for get_ads
CREATE OR REPLACE FUNCTION public.google_ads_get_ads (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL,
  p_limit INTEGER DEFAULT 20,
  p_order_by TEXT DEFAULT 'impressions',
  p_ad_strength_filter TEXT[] DEFAULT NULL
) RETURNS TABLE (
  ad_id TEXT,
  ad_type TEXT,
  status TEXT,
  ad_strength TEXT,
  headlines JSONB,
  descriptions JSONB,
  headline_count INTEGER,
  description_count INTEGER,
  final_urls TEXT[],
  campaign_name TEXT,
  ad_group_name TEXT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions FLOAT,
  conversion_value FLOAT,
  ctr FLOAT,
  cpc_micros BIGINT,
  cpa_micros BIGINT,
  roas FLOAT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
  SELECT * FROM google_ads_api.get_ads(
    p_customer_id,
    COALESCE(p_start_date, (CURRENT_DATE - INTERVAL '30 days')::DATE),
    COALESCE(p_end_date, CURRENT_DATE),
    p_limit,
    p_order_by,
    p_ad_strength_filter
  );
$$;

-- 2. Public wrapper for get_quality_scores
CREATE OR REPLACE FUNCTION public.google_ads_get_quality_scores (
  p_customer_id TEXT,
  p_limit INTEGER DEFAULT 50,
  p_min_impressions BIGINT DEFAULT 100,
  p_quality_score_max INTEGER DEFAULT NULL
) RETURNS TABLE (
  keyword_id TEXT,
  keyword_text TEXT,
  match_type TEXT,
  campaign_name TEXT,
  ad_group_name TEXT,
  quality_score INTEGER,
  creative_quality_score TEXT,
  post_click_quality_score TEXT,
  search_predicted_ctr TEXT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions FLOAT,
  ctr FLOAT,
  improvement_priority TEXT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
  SELECT * FROM google_ads_api.get_quality_scores(
    p_customer_id,
    p_limit,
    p_min_impressions,
    p_quality_score_max
  );
$$;

-- 3. Public wrapper for get_budget_analysis
CREATE OR REPLACE FUNCTION public.google_ads_get_budget_analysis (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL
) RETURNS TABLE (
  campaign_id TEXT,
  campaign_name TEXT,
  status TEXT,
  avg_daily_budget FLOAT,
  avg_daily_spend FLOAT,
  total_budget BIGINT,
  total_spend BIGINT,
  avg_utilization_pct FLOAT,
  days_limited INTEGER,
  total_days INTEGER,
  conversions FLOAT,
  conversion_value FLOAT,
  roas FLOAT,
  recommendation TEXT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
  SELECT * FROM google_ads_api.get_budget_analysis(
    p_customer_id,
    COALESCE(p_start_date, (CURRENT_DATE - INTERVAL '7 days')::DATE),
    COALESCE(p_end_date, CURRENT_DATE)
  );
$$;

-- 4. Public wrapper for get_ad_improvements
CREATE OR REPLACE FUNCTION public.google_ads_get_ad_improvements (
  p_customer_id TEXT,
  p_exclude_excellent BOOLEAN DEFAULT TRUE
) RETURNS TABLE (
  ad_id TEXT,
  ad_strength TEXT,
  headline_count INTEGER,
  description_count INTEGER,
  has_pinning BOOLEAN,
  campaign_name TEXT,
  ad_group_name TEXT,
  impressions BIGINT,
  clicks BIGINT,
  ctr FLOAT,
  suggestions TEXT[]
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
  SELECT * FROM google_ads_api.get_ad_improvements(
    p_customer_id,
    p_exclude_excellent
  );
$$;

-- Comments
COMMENT ON FUNCTION public.google_ads_get_ads IS 'Get RSA ads with performance metrics';

COMMENT ON FUNCTION public.google_ads_get_quality_scores IS 'Get keywords with Quality Score details';

COMMENT ON FUNCTION public.google_ads_get_budget_analysis IS 'Get budget utilization with recommendations';

COMMENT ON FUNCTION public.google_ads_get_ad_improvements IS 'Get ads needing improvement with suggestions';
