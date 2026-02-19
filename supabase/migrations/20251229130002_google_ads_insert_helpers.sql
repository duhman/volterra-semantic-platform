-- Public helper functions for Google Ads data insertion
-- Required because google_ads_api schema is not exposed via PostgREST

CREATE OR REPLACE FUNCTION public.google_ads_upsert_account(
  p_customer_id TEXT,
  p_descriptive_name TEXT DEFAULT NULL,
  p_currency_code TEXT DEFAULT NULL,
  p_time_zone TEXT DEFAULT NULL,
  p_manager_customer_id TEXT DEFAULT NULL
) RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = 'google_ads_api', 'public'
AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.accounts (customer_id, descriptive_name, currency_code, time_zone, manager_customer_id)
  VALUES (p_customer_id, p_descriptive_name, p_currency_code, p_time_zone, p_manager_customer_id)
  ON CONFLICT (customer_id) DO UPDATE SET
    descriptive_name = EXCLUDED.descriptive_name,
    currency_code = EXCLUDED.currency_code,
    time_zone = EXCLUDED.time_zone,
    manager_customer_id = EXCLUDED.manager_customer_id,
    updated_at = NOW()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.google_ads_upsert_campaign(
  p_campaign_id TEXT,
  p_account_id INTEGER,
  p_name TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_type TEXT DEFAULT NULL,
  p_budget_amount_micros BIGINT DEFAULT NULL,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL
) RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = 'google_ads_api', 'public'
AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.campaigns (campaign_id, account_id, name, status, type, budget_amount_micros, start_date, end_date)
  VALUES (p_campaign_id, p_account_id, p_name, p_status, p_type, p_budget_amount_micros, p_start_date, p_end_date)
  ON CONFLICT (campaign_id) DO UPDATE SET
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    type = EXCLUDED.type,
    budget_amount_micros = EXCLUDED.budget_amount_micros,
    start_date = EXCLUDED.start_date,
    end_date = EXCLUDED.end_date,
    updated_at = NOW()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.google_ads_upsert_metric(
  p_campaign_id INTEGER,
  p_date DATE,
  p_impressions INTEGER DEFAULT NULL,
  p_clicks INTEGER DEFAULT NULL,
  p_cost_micros BIGINT DEFAULT NULL,
  p_conversions FLOAT DEFAULT NULL,
  p_conversion_value FLOAT DEFAULT NULL
) RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = 'google_ads_api', 'public'
AS $$
DECLARE
  v_id INTEGER;
BEGIN
  INSERT INTO google_ads_api.campaign_metrics (campaign_id, date, impressions, clicks, cost_micros, conversions, conversion_value)
  VALUES (p_campaign_id, p_date, p_impressions, p_clicks, p_cost_micros, p_conversions, p_conversion_value)
  ON CONFLICT (campaign_id, date) DO UPDATE SET
    impressions = EXCLUDED.impressions,
    clicks = EXCLUDED.clicks,
    cost_micros = EXCLUDED.cost_micros,
    conversions = EXCLUDED.conversions,
    conversion_value = EXCLUDED.conversion_value
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.google_ads_upsert_account IS 'Insert or update Google Ads account';
COMMENT ON FUNCTION public.google_ads_upsert_campaign IS 'Insert or update Google Ads campaign';
COMMENT ON FUNCTION public.google_ads_upsert_metric IS 'Insert or update campaign metric';
