-- Google Ads Asset Performance Analysis Functions
-- Calculate CTR index, performance tiers, and identify underperforming assets
-- 1. Get asset performance with CTR index relative to account average
CREATE OR REPLACE FUNCTION google_ads_api.get_asset_performance (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '30 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE,
  p_field_type TEXT DEFAULT NULL, -- 'HEADLINE', 'DESCRIPTION', or NULL for both
  p_min_impressions INTEGER DEFAULT 100,
  p_analysis_type TEXT DEFAULT 'all', -- 'all', 'underperformers', 'top_performers'
  p_limit INTEGER DEFAULT 50
) RETURNS TABLE (
  asset_id TEXT,
  field_type TEXT,
  asset_text TEXT,
  pinned_position INTEGER,
  ad_id TEXT,
  campaign_name TEXT,
  ad_group_name TEXT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions NUMERIC,
  ctr NUMERIC,
  account_avg_ctr NUMERIC,
  ctr_index NUMERIC, -- asset_ctr / account_avg_ctr (>1 = above avg)
  performance_tier TEXT, -- 'TOP', 'ABOVE_AVG', 'AVERAGE', 'BELOW_AVG', 'POOR'
  suggested_action TEXT
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_account_avg_ctr NUMERIC;
BEGIN
  -- Calculate account-level average CTR for the date range
  SELECT
    CASE WHEN SUM(am.impressions) > 0
      THEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100
      ELSE 0
    END INTO v_account_avg_ctr
  FROM google_ads_api.asset_metrics am
  JOIN google_ads_api.ads ad ON am.ad_id = ad.id
  JOIN google_ads_api.ad_groups ag ON ad.ad_group_id = ag.id
  JOIN google_ads_api.campaigns c ON ag.campaign_id = c.id
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  WHERE a.customer_id = p_customer_id
    AND am.date BETWEEN p_start_date AND p_end_date;

  -- Handle edge case of no data
  IF v_account_avg_ctr IS NULL OR v_account_avg_ctr = 0 THEN
    v_account_avg_ctr := 1; -- Prevent division by zero
  END IF;

  RETURN QUERY
  SELECT
    am.asset_id,
    am.field_type,
    am.asset_text,
    am.pinned_position,
    ad.ad_id,
    c.name AS campaign_name,
    ag.name AS ad_group_name,
    SUM(am.impressions)::BIGINT AS impressions,
    SUM(am.clicks)::BIGINT AS clicks,
    SUM(am.cost_micros)::BIGINT AS cost_micros,
    SUM(am.conversions) AS conversions,
    CASE WHEN SUM(am.impressions) > 0
      THEN ROUND((SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100, 2)
      ELSE 0
    END AS ctr,
    ROUND(v_account_avg_ctr, 2) AS account_avg_ctr,
    -- CTR Index: how this asset performs vs account average
    CASE WHEN SUM(am.impressions) > 0 AND v_account_avg_ctr > 0
      THEN ROUND((SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr, 2)
      ELSE 0
    END AS ctr_index,
    -- Performance tier based on CTR index
    CASE
      WHEN SUM(am.impressions) > 0 AND v_account_avg_ctr > 0 THEN
        CASE
          WHEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr > 1.5 THEN 'TOP'
          WHEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr > 1.1 THEN 'ABOVE_AVG'
          WHEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr > 0.9 THEN 'AVERAGE'
          WHEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr > 0.5 THEN 'BELOW_AVG'
          ELSE 'POOR'
        END
      ELSE 'INSUFFICIENT_DATA'
    END AS performance_tier,
    -- Suggested action based on tier and impressions
    CASE
      WHEN SUM(am.impressions) > 0 AND v_account_avg_ctr > 0 THEN
        CASE
          WHEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr > 1.5
            THEN 'Scale: Use similar messaging patterns in other ads'
          WHEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr > 1.1
            THEN 'Test: Create variations of this asset'
          WHEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr > 0.9
            THEN 'Monitor: Performance is acceptable'
          WHEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr > 0.5
            THEN 'Review: Consider rewriting or replacing'
          ELSE 'Replace: Performance significantly below average'
        END
      ELSE 'Wait: Insufficient data for analysis'
    END AS suggested_action
  FROM google_ads_api.asset_metrics am
  JOIN google_ads_api.ads ad ON am.ad_id = ad.id
  JOIN google_ads_api.ad_groups ag ON ad.ad_group_id = ag.id
  JOIN google_ads_api.campaigns c ON ag.campaign_id = c.id
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  WHERE a.customer_id = p_customer_id
    AND am.date BETWEEN p_start_date AND p_end_date
    AND (p_field_type IS NULL OR am.field_type = p_field_type)
  GROUP BY
    am.asset_id, am.field_type, am.asset_text, am.pinned_position,
    ad.ad_id, c.name, ag.name
  HAVING SUM(am.impressions) >= p_min_impressions
    -- Filter by analysis type
    AND (
      p_analysis_type = 'all'
      OR (p_analysis_type = 'underperformers' AND
          CASE WHEN SUM(am.impressions) > 0 AND v_account_avg_ctr > 0
            THEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr
            ELSE 0 END < 0.9)
      OR (p_analysis_type = 'top_performers' AND
          CASE WHEN SUM(am.impressions) > 0 AND v_account_avg_ctr > 0
            THEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr
            ELSE 0 END > 1.1)
    )
  ORDER BY
    CASE p_analysis_type
      WHEN 'underperformers' THEN
        CASE WHEN SUM(am.impressions) > 0 AND v_account_avg_ctr > 0
          THEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr
          ELSE 999 END
      WHEN 'top_performers' THEN
        CASE WHEN SUM(am.impressions) > 0 AND v_account_avg_ctr > 0
          THEN -(SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100 / v_account_avg_ctr
          ELSE 0 END
      ELSE SUM(am.impressions)::NUMERIC
    END,
    SUM(am.impressions) DESC
  LIMIT p_limit;
END;
$$;

-- 2. Get ad-level asset analysis summary (aggregated across headlines/descriptions)
CREATE OR REPLACE FUNCTION google_ads_api.get_ad_asset_summary (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '30 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE,
  p_ad_id TEXT DEFAULT NULL -- Optional: filter to specific ad
) RETURNS TABLE (
  ad_id TEXT,
  campaign_name TEXT,
  ad_group_name TEXT,
  ad_strength TEXT,
  total_headlines INTEGER,
  top_headlines INTEGER,
  poor_headlines INTEGER,
  total_descriptions INTEGER,
  top_descriptions INTEGER,
  poor_descriptions INTEGER,
  best_headline TEXT,
  worst_headline TEXT,
  best_description TEXT,
  worst_description TEXT,
  optimization_score NUMERIC -- 0-100 based on asset mix
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  WITH asset_performance AS (
    SELECT
      ad.ad_id,
      c.name AS campaign_name,
      ag.name AS ad_group_name,
      ad.ad_strength,
      am.field_type,
      am.asset_text,
      SUM(am.impressions) AS impressions,
      SUM(am.clicks) AS clicks,
      CASE WHEN SUM(am.impressions) > 0
        THEN (SUM(am.clicks)::NUMERIC / SUM(am.impressions)) * 100
        ELSE 0
      END AS ctr
    FROM google_ads_api.asset_metrics am
    JOIN google_ads_api.ads ad ON am.ad_id = ad.id
    JOIN google_ads_api.ad_groups ag ON ad.ad_group_id = ag.id
    JOIN google_ads_api.campaigns c ON ag.campaign_id = c.id
    JOIN google_ads_api.accounts a ON c.account_id = a.id
    WHERE a.customer_id = p_customer_id
      AND am.date BETWEEN p_start_date AND p_end_date
      AND (p_ad_id IS NULL OR ad.ad_id = p_ad_id)
    GROUP BY ad.ad_id, c.name, ag.name, ad.ad_strength, am.field_type, am.asset_text
    HAVING SUM(am.impressions) >= 50
  ),
  ad_avg_ctr AS (
    SELECT
      ad_id,
      AVG(ctr) AS avg_ctr
    FROM asset_performance
    GROUP BY ad_id
  ),
  asset_tiers AS (
    SELECT
      ap.ad_id,
      ap.campaign_name,
      ap.ad_group_name,
      ap.ad_strength,
      ap.field_type,
      ap.asset_text,
      ap.ctr,
      CASE
        WHEN aac.avg_ctr > 0 AND ap.ctr / aac.avg_ctr > 1.3 THEN 'TOP'
        WHEN aac.avg_ctr > 0 AND ap.ctr / aac.avg_ctr < 0.7 THEN 'POOR'
        ELSE 'AVERAGE'
      END AS tier,
      ROW_NUMBER() OVER (
        PARTITION BY ap.ad_id, ap.field_type
        ORDER BY ap.ctr DESC
      ) AS best_rank,
      ROW_NUMBER() OVER (
        PARTITION BY ap.ad_id, ap.field_type
        ORDER BY ap.ctr ASC
      ) AS worst_rank
    FROM asset_performance ap
    JOIN ad_avg_ctr aac ON ap.ad_id = aac.ad_id
  )
  SELECT
    at.ad_id::TEXT,
    MAX(at.campaign_name)::TEXT,
    MAX(at.ad_group_name)::TEXT,
    MAX(at.ad_strength)::TEXT,
    COUNT(*) FILTER (WHERE at.field_type = 'HEADLINE')::INTEGER AS total_headlines,
    COUNT(*) FILTER (WHERE at.field_type = 'HEADLINE' AND at.tier = 'TOP')::INTEGER AS top_headlines,
    COUNT(*) FILTER (WHERE at.field_type = 'HEADLINE' AND at.tier = 'POOR')::INTEGER AS poor_headlines,
    COUNT(*) FILTER (WHERE at.field_type = 'DESCRIPTION')::INTEGER AS total_descriptions,
    COUNT(*) FILTER (WHERE at.field_type = 'DESCRIPTION' AND at.tier = 'TOP')::INTEGER AS top_descriptions,
    COUNT(*) FILTER (WHERE at.field_type = 'DESCRIPTION' AND at.tier = 'POOR')::INTEGER AS poor_descriptions,
    MAX(CASE WHEN at.field_type = 'HEADLINE' AND at.best_rank = 1 THEN at.asset_text END)::TEXT AS best_headline,
    MAX(CASE WHEN at.field_type = 'HEADLINE' AND at.worst_rank = 1 THEN at.asset_text END)::TEXT AS worst_headline,
    MAX(CASE WHEN at.field_type = 'DESCRIPTION' AND at.best_rank = 1 THEN at.asset_text END)::TEXT AS best_description,
    MAX(CASE WHEN at.field_type = 'DESCRIPTION' AND at.worst_rank = 1 THEN at.asset_text END)::TEXT AS worst_description,
    -- Optimization score: reward top performers, penalize poor ones
    ROUND(
      GREATEST(0, LEAST(100,
        50 +
        (COUNT(*) FILTER (WHERE at.tier = 'TOP') * 10) -
        (COUNT(*) FILTER (WHERE at.tier = 'POOR') * 15)
      ))::NUMERIC, 0
    ) AS optimization_score
  FROM asset_tiers at
  GROUP BY at.ad_id
  ORDER BY
    MAX(at.campaign_name),
    MAX(at.ad_group_name);
END;
$$;

-- 3. Public wrapper for get_asset_performance
CREATE OR REPLACE FUNCTION public.google_ads_get_asset_performance (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL,
  p_field_type TEXT DEFAULT NULL,
  p_min_impressions INTEGER DEFAULT 100,
  p_analysis_type TEXT DEFAULT 'all',
  p_limit INTEGER DEFAULT 50
) RETURNS TABLE (
  asset_id TEXT,
  field_type TEXT,
  asset_text TEXT,
  pinned_position INTEGER,
  ad_id TEXT,
  campaign_name TEXT,
  ad_group_name TEXT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions NUMERIC,
  ctr NUMERIC,
  account_avg_ctr NUMERIC,
  ctr_index NUMERIC,
  performance_tier TEXT,
  suggested_action TEXT
) LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY SELECT * FROM google_ads_api.get_asset_performance(
    p_customer_id,
    COALESCE(p_start_date, (CURRENT_DATE - INTERVAL '30 days')::DATE),
    COALESCE(p_end_date, CURRENT_DATE),
    p_field_type,
    p_min_impressions,
    p_analysis_type,
    p_limit
  );
END;
$$;

-- 4. Public wrapper for get_ad_asset_summary
CREATE OR REPLACE FUNCTION public.google_ads_get_ad_asset_summary (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL,
  p_ad_id TEXT DEFAULT NULL
) RETURNS TABLE (
  ad_id TEXT,
  campaign_name TEXT,
  ad_group_name TEXT,
  ad_strength TEXT,
  total_headlines INTEGER,
  top_headlines INTEGER,
  poor_headlines INTEGER,
  total_descriptions INTEGER,
  top_descriptions INTEGER,
  poor_descriptions INTEGER,
  best_headline TEXT,
  worst_headline TEXT,
  best_description TEXT,
  worst_description TEXT,
  optimization_score NUMERIC
) LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY SELECT * FROM google_ads_api.get_ad_asset_summary(
    p_customer_id,
    COALESCE(p_start_date, (CURRENT_DATE - INTERVAL '30 days')::DATE),
    COALESCE(p_end_date, CURRENT_DATE),
    p_ad_id
  );
END;
$$;

-- Comments
COMMENT ON FUNCTION google_ads_api.get_asset_performance IS 'Analyze individual asset (headline/description) performance with CTR index relative to account average';

COMMENT ON FUNCTION google_ads_api.get_ad_asset_summary IS 'Get ad-level summary of asset performance tiers and optimization score';

COMMENT ON FUNCTION public.google_ads_get_asset_performance IS 'Public wrapper for asset performance analysis';

COMMENT ON FUNCTION public.google_ads_get_ad_asset_summary IS 'Public wrapper for ad asset summary';
