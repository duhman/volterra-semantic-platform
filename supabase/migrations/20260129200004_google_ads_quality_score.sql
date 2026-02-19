-- Google Ads Quality Score columns for keywords
-- Adds Quality Score components for landing page and ad relevance analysis
-- Add Quality Score columns to keywords table
ALTER TABLE google_ads_api.keywords
ADD COLUMN IF NOT EXISTS quality_score INTEGER,
ADD COLUMN IF NOT EXISTS creative_quality_score TEXT, -- ad relevance: BELOW_AVERAGE, AVERAGE, ABOVE_AVERAGE
ADD COLUMN IF NOT EXISTS post_click_quality_score TEXT, -- landing page exp: BELOW_AVERAGE, AVERAGE, ABOVE_AVERAGE
ADD COLUMN IF NOT EXISTS search_predicted_ctr TEXT;

-- expected CTR: BELOW_AVERAGE, AVERAGE, ABOVE_AVERAGE
-- Index for Quality Score queries
CREATE INDEX IF NOT EXISTS idx_keywords_quality_score ON google_ads_api.keywords (quality_score);

-- Update upsert function to include Quality Score fields
CREATE OR REPLACE FUNCTION public.google_ads_upsert_keyword (
  p_keyword_id TEXT,
  p_campaign_id INTEGER,
  p_ad_group_id TEXT DEFAULT NULL,
  p_ad_group_name TEXT DEFAULT NULL,
  p_keyword_text TEXT DEFAULT NULL,
  p_match_type TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_quality_score INTEGER DEFAULT NULL,
  p_creative_quality_score TEXT DEFAULT NULL,
  p_post_click_quality_score TEXT DEFAULT NULL,
  p_search_predicted_ctr TEXT DEFAULT NULL
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.keywords (
    keyword_id, campaign_id, ad_group_id, ad_group_name,
    keyword_text, match_type, status,
    quality_score, creative_quality_score, post_click_quality_score, search_predicted_ctr
  )
  VALUES (
    p_keyword_id, p_campaign_id, p_ad_group_id, p_ad_group_name,
    p_keyword_text, p_match_type, p_status,
    p_quality_score, p_creative_quality_score, p_post_click_quality_score, p_search_predicted_ctr
  )
  ON CONFLICT (keyword_id) DO UPDATE SET
    ad_group_id = EXCLUDED.ad_group_id,
    ad_group_name = EXCLUDED.ad_group_name,
    keyword_text = EXCLUDED.keyword_text,
    match_type = EXCLUDED.match_type,
    status = EXCLUDED.status,
    quality_score = COALESCE(EXCLUDED.quality_score, google_ads_api.keywords.quality_score),
    creative_quality_score = COALESCE(EXCLUDED.creative_quality_score, google_ads_api.keywords.creative_quality_score),
    post_click_quality_score = COALESCE(EXCLUDED.post_click_quality_score, google_ads_api.keywords.post_click_quality_score),
    search_predicted_ctr = COALESCE(EXCLUDED.search_predicted_ctr, google_ads_api.keywords.search_predicted_ctr),
    updated_at = NOW()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Comments
COMMENT ON COLUMN google_ads_api.keywords.quality_score IS 'Overall Quality Score (1-10)';

COMMENT ON COLUMN google_ads_api.keywords.creative_quality_score IS 'Ad relevance component';

COMMENT ON COLUMN google_ads_api.keywords.post_click_quality_score IS 'Landing page experience component';

COMMENT ON COLUMN google_ads_api.keywords.search_predicted_ctr IS 'Expected CTR component';
