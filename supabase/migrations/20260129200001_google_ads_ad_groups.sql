-- Google Ads Ad Groups table
-- Required for ad-level reporting (ads belong to ad groups)
CREATE TABLE IF NOT EXISTS google_ads_api.ad_groups (
  id SERIAL PRIMARY KEY,
  ad_group_id TEXT UNIQUE NOT NULL,
  campaign_id INTEGER REFERENCES google_ads_api.campaigns (id),
  name TEXT,
  status TEXT, -- ENABLED, PAUSED, REMOVED
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_ad_groups_campaign ON google_ads_api.ad_groups (campaign_id);

CREATE INDEX IF NOT EXISTS idx_ad_groups_status ON google_ads_api.ad_groups (status);

-- RLS
ALTER TABLE google_ads_api.ad_groups ENABLE ROW LEVEL SECURITY;

-- Upsert helper
CREATE OR REPLACE FUNCTION public.google_ads_upsert_ad_group (
  p_ad_group_id TEXT,
  p_campaign_id INTEGER,
  p_name TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.ad_groups (ad_group_id, campaign_id, name, status)
  VALUES (p_ad_group_id, p_campaign_id, p_name, p_status)
  ON CONFLICT (ad_group_id) DO UPDATE SET
    campaign_id = EXCLUDED.campaign_id,
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    updated_at = NOW()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Comments
COMMENT ON TABLE google_ads_api.ad_groups IS 'Ad groups within campaigns';

COMMENT ON FUNCTION public.google_ads_upsert_ad_group IS 'Insert or update ad group';
