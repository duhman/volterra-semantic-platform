-- Google Ads Daily Budget Utilization table
-- Tracks budget spend vs. allocation for shift recommendations
CREATE TABLE IF NOT EXISTS google_ads_api.daily_budget_utilization (
  id SERIAL PRIMARY KEY,
  campaign_id INTEGER REFERENCES google_ads_api.campaigns (id),
  date DATE NOT NULL,
  budget_amount_micros BIGINT, -- Daily budget
  spend_micros BIGINT, -- Actual spend
  utilization_pct FLOAT, -- spend / budget * 100
  is_limited BOOLEAN DEFAULT FALSE, -- True if budget-limited
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (campaign_id, date)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_budget_util_campaign_date ON google_ads_api.daily_budget_utilization (campaign_id, date);

CREATE INDEX IF NOT EXISTS idx_budget_util_date ON google_ads_api.daily_budget_utilization (date);

CREATE INDEX IF NOT EXISTS idx_budget_util_limited ON google_ads_api.daily_budget_utilization (is_limited);

-- RLS
ALTER TABLE google_ads_api.daily_budget_utilization ENABLE ROW LEVEL SECURITY;

-- Upsert helper
CREATE OR REPLACE FUNCTION public.google_ads_upsert_budget_utilization (
  p_campaign_id INTEGER,
  p_date DATE,
  p_budget_amount_micros BIGINT,
  p_spend_micros BIGINT
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
  v_utilization FLOAT;
  v_is_limited BOOLEAN;
BEGIN
  -- Calculate utilization percentage
  v_utilization := CASE
    WHEN p_budget_amount_micros > 0
    THEN (p_spend_micros::FLOAT / p_budget_amount_micros) * 100
    ELSE 0
  END;

  -- Budget is limited if utilization > 95%
  v_is_limited := v_utilization > 95;

  INSERT INTO google_ads_api.daily_budget_utilization (
    campaign_id, date, budget_amount_micros, spend_micros,
    utilization_pct, is_limited
  )
  VALUES (
    p_campaign_id, p_date, p_budget_amount_micros, p_spend_micros,
    v_utilization, v_is_limited
  )
  ON CONFLICT (campaign_id, date) DO UPDATE SET
    budget_amount_micros = EXCLUDED.budget_amount_micros,
    spend_micros = EXCLUDED.spend_micros,
    utilization_pct = v_utilization,
    is_limited = v_is_limited
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Comments
COMMENT ON TABLE google_ads_api.daily_budget_utilization IS 'Daily budget utilization for shift recommendations';

COMMENT ON FUNCTION public.google_ads_upsert_budget_utilization IS 'Insert or update budget utilization with auto-calculated fields';
