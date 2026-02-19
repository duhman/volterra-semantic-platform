-- Google Ads Phase 2 RPC Query Functions
-- Functions for ads, quality_scores, budget_analysis, ad_improvements actions
-- 1. Get ads with performance metrics
CREATE OR REPLACE FUNCTION google_ads_api.get_ads (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '30 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE,
  p_limit INTEGER DEFAULT 20,
  p_order_by TEXT DEFAULT 'impressions', -- impressions, clicks, cost, conversions, ctr
  p_ad_strength_filter TEXT[] DEFAULT NULL -- NULL = all, or ['POOR', 'AVERAGE']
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
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    ad.ad_id,
    ad.ad_type,
    ad.status,
    ad.ad_strength,
    ad.headlines,
    ad.descriptions,
    COALESCE(jsonb_array_length(ad.headlines), 0)::INTEGER as headline_count,
    COALESCE(jsonb_array_length(ad.descriptions), 0)::INTEGER as description_count,
    ad.final_urls,
    c.name as campaign_name,
    ag.name as ad_group_name,
    COALESCE(SUM(m.impressions), 0)::BIGINT as impressions,
    COALESCE(SUM(m.clicks), 0)::BIGINT as clicks,
    COALESCE(SUM(m.cost_micros), 0)::BIGINT as cost_micros,
    COALESCE(SUM(m.conversions), 0) as conversions,
    COALESCE(SUM(m.conversion_value), 0) as conversion_value,
    CASE WHEN SUM(m.impressions) > 0
      THEN (SUM(m.clicks)::FLOAT / SUM(m.impressions)) * 100
      ELSE 0 END as ctr,
    CASE WHEN SUM(m.clicks) > 0
      THEN (SUM(m.cost_micros) / SUM(m.clicks))::BIGINT
      ELSE 0 END as cpc_micros,
    CASE WHEN SUM(m.conversions) > 0
      THEN (SUM(m.cost_micros) / SUM(m.conversions))::BIGINT
      ELSE 0 END as cpa_micros,
    CASE WHEN SUM(m.cost_micros) > 0
      THEN (SUM(m.conversion_value) * 1000000) / SUM(m.cost_micros)
      ELSE 0 END as roas
  FROM google_ads_api.ads ad
  JOIN google_ads_api.ad_groups ag ON ad.ad_group_id = ag.id
  JOIN google_ads_api.campaigns c ON ag.campaign_id = c.id
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  LEFT JOIN google_ads_api.ad_metrics m
    ON m.ad_id = ad.id
    AND m.date BETWEEN p_start_date AND p_end_date
  WHERE a.customer_id = p_customer_id
    AND ad.status != 'REMOVED'
    AND (p_ad_strength_filter IS NULL OR ad.ad_strength = ANY(p_ad_strength_filter))
  GROUP BY ad.id, ad.ad_id, ad.ad_type, ad.status, ad.ad_strength,
           ad.headlines, ad.descriptions, ad.final_urls, c.name, ag.name
  ORDER BY
    CASE p_order_by
      WHEN 'impressions' THEN COALESCE(SUM(m.impressions), 0)
      WHEN 'clicks' THEN COALESCE(SUM(m.clicks), 0)
      WHEN 'cost' THEN COALESCE(SUM(m.cost_micros), 0)
      WHEN 'conversions' THEN COALESCE(SUM(m.conversions), 0)::BIGINT
      WHEN 'ctr' THEN CASE WHEN SUM(m.impressions) > 0
        THEN (SUM(m.clicks)::FLOAT / SUM(m.impressions)) * 1000000
        ELSE 0 END::BIGINT
      ELSE COALESCE(SUM(m.impressions), 0)
    END DESC
  LIMIT p_limit;
END;
$$;

-- 2. Get keywords with Quality Score details
CREATE OR REPLACE FUNCTION google_ads_api.get_quality_scores (
  p_customer_id TEXT,
  p_limit INTEGER DEFAULT 50,
  p_min_impressions BIGINT DEFAULT 100,
  p_quality_score_max INTEGER DEFAULT NULL -- NULL = all, 7 = only QS <= 7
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
  improvement_priority TEXT -- HIGH, MEDIUM, LOW based on impressions and QS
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
    k.quality_score,
    k.creative_quality_score,
    k.post_click_quality_score,
    k.search_predicted_ctr,
    COALESCE(SUM(m.impressions), 0)::BIGINT as impressions,
    COALESCE(SUM(m.clicks), 0)::BIGINT as clicks,
    COALESCE(SUM(m.cost_micros), 0)::BIGINT as cost_micros,
    COALESCE(SUM(m.conversions), 0) as conversions,
    CASE WHEN SUM(m.impressions) > 0
      THEN (SUM(m.clicks)::FLOAT / SUM(m.impressions)) * 100
      ELSE 0 END as ctr,
    CASE
      WHEN k.quality_score <= 4 AND COALESCE(SUM(m.impressions), 0) > 1000 THEN 'HIGH'
      WHEN k.quality_score <= 6 AND COALESCE(SUM(m.impressions), 0) > 500 THEN 'MEDIUM'
      ELSE 'LOW'
    END as improvement_priority
  FROM google_ads_api.keywords k
  JOIN google_ads_api.campaigns c ON k.campaign_id = c.id
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  LEFT JOIN google_ads_api.keyword_metrics m
    ON m.keyword_id = k.id
    AND m.date >= (CURRENT_DATE - INTERVAL '30 days')::DATE
  WHERE a.customer_id = p_customer_id
    AND k.quality_score IS NOT NULL
    AND (p_quality_score_max IS NULL OR k.quality_score <= p_quality_score_max)
  GROUP BY k.id, k.keyword_id, k.keyword_text, k.match_type, c.name,
           k.ad_group_name, k.quality_score, k.creative_quality_score,
           k.post_click_quality_score, k.search_predicted_ctr
  HAVING COALESCE(SUM(m.impressions), 0) >= p_min_impressions
  ORDER BY k.quality_score ASC, COALESCE(SUM(m.impressions), 0) DESC
  LIMIT p_limit;
END;
$$;

-- 3. Get budget utilization analysis
CREATE OR REPLACE FUNCTION google_ads_api.get_budget_analysis (
  p_customer_id TEXT,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '7 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE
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
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    c.campaign_id,
    c.name as campaign_name,
    c.status,
    AVG(bu.budget_amount_micros / 1000000.0)::FLOAT as avg_daily_budget,
    AVG(bu.spend_micros / 1000000.0)::FLOAT as avg_daily_spend,
    SUM(bu.budget_amount_micros)::BIGINT as total_budget,
    SUM(bu.spend_micros)::BIGINT as total_spend,
    AVG(bu.utilization_pct)::FLOAT as avg_utilization_pct,
    COUNT(*) FILTER (WHERE bu.is_limited)::INTEGER as days_limited,
    COUNT(*)::INTEGER as total_days,
    COALESCE(SUM(cm.conversions), 0) as conversions,
    COALESCE(SUM(cm.conversion_value), 0) as conversion_value,
    CASE WHEN SUM(bu.spend_micros) > 0
      THEN (SUM(cm.conversion_value) * 1000000) / SUM(bu.spend_micros)
      ELSE 0 END as roas,
    CASE
      -- High utilization + good ROAS = increase budget
      WHEN AVG(bu.utilization_pct) > 95 AND
           CASE WHEN SUM(bu.spend_micros) > 0
             THEN (SUM(cm.conversion_value) * 1000000) / SUM(bu.spend_micros)
             ELSE 0 END > 2
        THEN 'INCREASE_BUDGET'
      -- High utilization + bad ROAS = investigate
      WHEN AVG(bu.utilization_pct) > 95 AND
           CASE WHEN SUM(bu.spend_micros) > 0
             THEN (SUM(cm.conversion_value) * 1000000) / SUM(bu.spend_micros)
             ELSE 0 END < 1
        THEN 'INVESTIGATE'
      -- Low utilization + good ROAS = expand targeting
      WHEN AVG(bu.utilization_pct) < 50 AND
           CASE WHEN SUM(bu.spend_micros) > 0
             THEN (SUM(cm.conversion_value) * 1000000) / SUM(bu.spend_micros)
             ELSE 0 END > 2
        THEN 'EXPAND_TARGETING'
      -- Low utilization + bad ROAS = reduce or pause
      WHEN AVG(bu.utilization_pct) < 50 AND
           CASE WHEN SUM(bu.spend_micros) > 0
             THEN (SUM(cm.conversion_value) * 1000000) / SUM(bu.spend_micros)
             ELSE 0 END < 1
        THEN 'REDUCE_OR_PAUSE'
      ELSE 'MAINTAIN'
    END as recommendation
  FROM google_ads_api.campaigns c
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  LEFT JOIN google_ads_api.daily_budget_utilization bu
    ON bu.campaign_id = c.id
    AND bu.date BETWEEN p_start_date AND p_end_date
  LEFT JOIN google_ads_api.campaign_metrics cm
    ON cm.campaign_id = c.id
    AND cm.date BETWEEN p_start_date AND p_end_date
  WHERE a.customer_id = p_customer_id
    AND c.status = 'ENABLED'
  GROUP BY c.id, c.campaign_id, c.name, c.status
  HAVING COUNT(bu.id) > 0 -- Only campaigns with budget data
  ORDER BY
    CASE
      WHEN AVG(bu.utilization_pct) > 95 THEN 1 -- Budget-limited first
      WHEN AVG(bu.utilization_pct) < 50 THEN 2 -- Under-utilized second
      ELSE 3
    END,
    SUM(bu.spend_micros) DESC;
END;
$$;

-- 4. Get ads needing improvement
CREATE OR REPLACE FUNCTION google_ads_api.get_ad_improvements (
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
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    ad.ad_id,
    ad.ad_strength,
    COALESCE(jsonb_array_length(ad.headlines), 0)::INTEGER as headline_count,
    COALESCE(jsonb_array_length(ad.descriptions), 0)::INTEGER as description_count,
    EXISTS (
      SELECT 1 FROM jsonb_array_elements(ad.headlines) h
      WHERE h->>'pinnedField' IS NOT NULL
    ) as has_pinning,
    c.name as campaign_name,
    ag.name as ad_group_name,
    COALESCE(SUM(m.impressions), 0)::BIGINT as impressions,
    COALESCE(SUM(m.clicks), 0)::BIGINT as clicks,
    CASE WHEN SUM(m.impressions) > 0
      THEN (SUM(m.clicks)::FLOAT / SUM(m.impressions)) * 100
      ELSE 0 END as ctr,
    ARRAY_REMOVE(ARRAY[
      CASE WHEN COALESCE(jsonb_array_length(ad.headlines), 0) < 10
        THEN 'Add more headlines (currently ' || COALESCE(jsonb_array_length(ad.headlines), 0) || '/15)'
        ELSE NULL END,
      CASE WHEN COALESCE(jsonb_array_length(ad.headlines), 0) < 15
        THEN 'Consider adding headlines to reach 15 max'
        ELSE NULL END,
      CASE WHEN COALESCE(jsonb_array_length(ad.descriptions), 0) < 3
        THEN 'Add more descriptions (currently ' || COALESCE(jsonb_array_length(ad.descriptions), 0) || '/4)'
        ELSE NULL END,
      CASE WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(ad.headlines) h
        WHERE h->>'pinnedField' IS NOT NULL
      )
        THEN 'Review pinning strategy - excessive pinning limits combinations'
        ELSE NULL END,
      CASE WHEN ad.ad_strength = 'POOR'
        THEN 'Priority: Ad strength is POOR - improve headlines/descriptions variety'
        ELSE NULL END,
      CASE WHEN ad.ad_strength = 'AVERAGE'
        THEN 'Ad strength AVERAGE - add unique, keyword-rich headlines'
        ELSE NULL END
    ], NULL) as suggestions
  FROM google_ads_api.ads ad
  JOIN google_ads_api.ad_groups ag ON ad.ad_group_id = ag.id
  JOIN google_ads_api.campaigns c ON ag.campaign_id = c.id
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  LEFT JOIN google_ads_api.ad_metrics m
    ON m.ad_id = ad.id
    AND m.date >= (CURRENT_DATE - INTERVAL '30 days')::DATE
  WHERE a.customer_id = p_customer_id
    AND ad.status = 'ENABLED'
    AND ad.ad_type = 'RESPONSIVE_SEARCH_AD'
    AND (NOT p_exclude_excellent OR ad.ad_strength != 'EXCELLENT')
  GROUP BY ad.id, ad.ad_id, ad.ad_strength, ad.headlines, ad.descriptions,
           c.name, ag.name
  ORDER BY
    CASE ad.ad_strength
      WHEN 'POOR' THEN 1
      WHEN 'AVERAGE' THEN 2
      WHEN 'GOOD' THEN 3
      WHEN 'PENDING' THEN 4
      ELSE 5
    END,
    COALESCE(SUM(m.impressions), 0) DESC;
END;
$$;

-- Comments
COMMENT ON FUNCTION google_ads_api.get_ads IS 'Get RSA ads with performance metrics and creative details';

COMMENT ON FUNCTION google_ads_api.get_quality_scores IS 'Get keywords with Quality Score components for optimization';

COMMENT ON FUNCTION google_ads_api.get_budget_analysis IS 'Get budget utilization with shift recommendations';

COMMENT ON FUNCTION google_ads_api.get_ad_improvements IS 'Get ads needing improvement with specific suggestions';
