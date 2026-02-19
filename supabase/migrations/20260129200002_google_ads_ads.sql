-- Google Ads Responsive Search Ads table
-- Stores RSA creative data: headlines, descriptions, ad strength
CREATE TABLE IF NOT EXISTS google_ads_api.ads (
  id SERIAL PRIMARY KEY,
  ad_id TEXT UNIQUE NOT NULL,
  ad_group_id INTEGER REFERENCES google_ads_api.ad_groups (id),
  ad_type TEXT, -- RESPONSIVE_SEARCH_AD, EXPANDED_TEXT_AD, etc.
  status TEXT, -- ENABLED, PAUSED, REMOVED
  ad_strength TEXT, -- EXCELLENT, GOOD, AVERAGE, POOR, PENDING, UNKNOWN
  headlines JSONB, -- Array of {text, pinned_field}
  descriptions JSONB, -- Array of {text, pinned_field}
  final_urls TEXT[],
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_ads_ad_group ON google_ads_api.ads (ad_group_id);

CREATE INDEX IF NOT EXISTS idx_ads_status ON google_ads_api.ads (status);

CREATE INDEX IF NOT EXISTS idx_ads_strength ON google_ads_api.ads (ad_strength);

CREATE INDEX IF NOT EXISTS idx_ads_type ON google_ads_api.ads (ad_type);

-- RLS
ALTER TABLE google_ads_api.ads ENABLE ROW LEVEL SECURITY;

-- Upsert helper
CREATE OR REPLACE FUNCTION public.google_ads_upsert_ad (
  p_ad_id TEXT,
  p_ad_group_id INTEGER,
  p_ad_type TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_ad_strength TEXT DEFAULT NULL,
  p_headlines JSONB DEFAULT NULL,
  p_descriptions JSONB DEFAULT NULL,
  p_final_urls TEXT[] DEFAULT NULL
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.ads (
    ad_id, ad_group_id, ad_type, status, ad_strength,
    headlines, descriptions, final_urls
  )
  VALUES (
    p_ad_id, p_ad_group_id, p_ad_type, p_status, p_ad_strength,
    p_headlines, p_descriptions, p_final_urls
  )
  ON CONFLICT (ad_id) DO UPDATE SET
    ad_group_id = EXCLUDED.ad_group_id,
    ad_type = EXCLUDED.ad_type,
    status = EXCLUDED.status,
    ad_strength = EXCLUDED.ad_strength,
    headlines = EXCLUDED.headlines,
    descriptions = EXCLUDED.descriptions,
    final_urls = EXCLUDED.final_urls,
    updated_at = NOW()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Comments
COMMENT ON TABLE google_ads_api.ads IS 'Responsive Search Ads with creative elements';

COMMENT ON FUNCTION public.google_ads_upsert_ad IS 'Insert or update ad with RSA data';
