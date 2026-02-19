-- Google Ads API schema for GPT analytics
-- Based on Prisma schema from google-ads-api project

CREATE SCHEMA IF NOT EXISTS google_ads_api;

-- Accounts table
CREATE TABLE IF NOT EXISTS google_ads_api.accounts (
  id SERIAL PRIMARY KEY,
  customer_id TEXT UNIQUE NOT NULL,
  descriptive_name TEXT,
  currency_code TEXT,
  time_zone TEXT,
  manager_customer_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Campaigns table  
CREATE TABLE IF NOT EXISTS google_ads_api.campaigns (
  id SERIAL PRIMARY KEY,
  campaign_id TEXT UNIQUE NOT NULL,
  account_id INTEGER REFERENCES google_ads_api.accounts(id),
  name TEXT,
  status TEXT,
  type TEXT,
  budget_amount_micros BIGINT,
  start_date DATE,
  end_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Campaign metrics (daily aggregates)
CREATE TABLE IF NOT EXISTS google_ads_api.campaign_metrics (
  id SERIAL PRIMARY KEY,
  campaign_id INTEGER REFERENCES google_ads_api.campaigns(id),
  date DATE NOT NULL,
  impressions INTEGER,
  clicks INTEGER,
  cost_micros BIGINT,
  conversions FLOAT,
  conversion_value FLOAT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  
  UNIQUE(campaign_id, date)
);

-- Indexes for query performance
CREATE INDEX IF NOT EXISTS idx_campaign_metrics_date 
  ON google_ads_api.campaign_metrics(date);
CREATE INDEX IF NOT EXISTS idx_campaign_metrics_campaign_date 
  ON google_ads_api.campaign_metrics(campaign_id, date);
CREATE INDEX IF NOT EXISTS idx_campaigns_account 
  ON google_ads_api.campaigns(account_id);

-- RLS: Service role only (internal GPT access)
ALTER TABLE google_ads_api.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_ads_api.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_ads_api.campaign_metrics ENABLE ROW LEVEL SECURITY;

-- RPC function to get accounts with campaign counts
CREATE OR REPLACE FUNCTION google_ads_api.get_accounts()
RETURNS TABLE (
  id INTEGER,
  customer_id TEXT,
  descriptive_name TEXT,
  currency_code TEXT,
  time_zone TEXT,
  campaign_count BIGINT,
  updated_at TIMESTAMPTZ
) LANGUAGE sql STABLE
SET search_path = 'google_ads_api', 'public'
AS $$
  SELECT 
    a.id,
    a.customer_id,
    a.descriptive_name,
    a.currency_code,
    a.time_zone,
    COUNT(c.id) as campaign_count,
    a.updated_at
  FROM google_ads_api.accounts a
  LEFT JOIN google_ads_api.campaigns c ON c.account_id = a.id
  GROUP BY a.id
  ORDER BY a.descriptive_name;
$$;

-- RPC function to get campaigns with metrics for a customer
CREATE OR REPLACE FUNCTION google_ads_api.get_campaigns(
  p_customer_id TEXT,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '30 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE
)
RETURNS TABLE (
  campaign_id TEXT,
  name TEXT,
  status TEXT,
  type TEXT,
  budget_amount_micros BIGINT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions FLOAT,
  conversion_value FLOAT,
  ctr FLOAT,
  cpc_micros FLOAT,
  cpa_micros FLOAT,
  roas FLOAT
) LANGUAGE sql STABLE
SET search_path = 'google_ads_api', 'public'
AS $$
  SELECT 
    c.campaign_id,
    c.name,
    c.status,
    c.type,
    c.budget_amount_micros,
    COALESCE(SUM(m.impressions), 0)::BIGINT as impressions,
    COALESCE(SUM(m.clicks), 0)::BIGINT as clicks,
    COALESCE(SUM(m.cost_micros), 0)::BIGINT as cost_micros,
    COALESCE(SUM(m.conversions), 0) as conversions,
    COALESCE(SUM(m.conversion_value), 0) as conversion_value,
    CASE WHEN SUM(m.impressions) > 0 
      THEN (SUM(m.clicks)::FLOAT / SUM(m.impressions)) * 100 
      ELSE 0 END as ctr,
    CASE WHEN SUM(m.clicks) > 0 
      THEN SUM(m.cost_micros)::FLOAT / SUM(m.clicks) 
      ELSE 0 END as cpc_micros,
    CASE WHEN SUM(m.conversions) > 0 
      THEN SUM(m.cost_micros)::FLOAT / SUM(m.conversions) 
      ELSE 0 END as cpa_micros,
    CASE WHEN SUM(m.cost_micros) > 0 
      THEN (SUM(m.conversion_value) * 1000000)::FLOAT / SUM(m.cost_micros) 
      ELSE 0 END as roas
  FROM google_ads_api.campaigns c
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  LEFT JOIN google_ads_api.campaign_metrics m 
    ON m.campaign_id = c.id 
    AND m.date BETWEEN p_start_date AND p_end_date
  WHERE a.customer_id = p_customer_id
  GROUP BY c.id, c.campaign_id, c.name, c.status, c.type, c.budget_amount_micros
  ORDER BY COALESCE(SUM(m.cost_micros), 0) DESC;
$$;

-- RPC function to get aggregate insights for a customer
CREATE OR REPLACE FUNCTION google_ads_api.get_insights(
  p_customer_id TEXT,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '30 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE
)
RETURNS TABLE (
  total_impressions BIGINT,
  total_clicks BIGINT,
  total_cost_micros BIGINT,
  total_conversions FLOAT,
  total_conversion_value FLOAT,
  avg_ctr FLOAT,
  avg_cpc_micros FLOAT,
  avg_cpa_micros FLOAT,
  overall_roas FLOAT,
  active_campaigns BIGINT,
  total_budget_micros BIGINT
) LANGUAGE sql STABLE
SET search_path = 'google_ads_api', 'public'
AS $$
  SELECT 
    COALESCE(SUM(m.impressions), 0)::BIGINT as total_impressions,
    COALESCE(SUM(m.clicks), 0)::BIGINT as total_clicks,
    COALESCE(SUM(m.cost_micros), 0)::BIGINT as total_cost_micros,
    COALESCE(SUM(m.conversions), 0) as total_conversions,
    COALESCE(SUM(m.conversion_value), 0) as total_conversion_value,
    CASE WHEN SUM(m.impressions) > 0 
      THEN (SUM(m.clicks)::FLOAT / SUM(m.impressions)) * 100 
      ELSE 0 END as avg_ctr,
    CASE WHEN SUM(m.clicks) > 0 
      THEN SUM(m.cost_micros)::FLOAT / SUM(m.clicks) 
      ELSE 0 END as avg_cpc_micros,
    CASE WHEN SUM(m.conversions) > 0 
      THEN SUM(m.cost_micros)::FLOAT / SUM(m.conversions) 
      ELSE 0 END as avg_cpa_micros,
    CASE WHEN SUM(m.cost_micros) > 0 
      THEN (SUM(m.conversion_value) * 1000000)::FLOAT / SUM(m.cost_micros) 
      ELSE 0 END as overall_roas,
    COUNT(DISTINCT CASE WHEN c.status = 'ENABLED' THEN c.id END)::BIGINT as active_campaigns,
    COALESCE(SUM(DISTINCT c.budget_amount_micros), 0)::BIGINT as total_budget_micros
  FROM google_ads_api.campaigns c
  JOIN google_ads_api.accounts a ON c.account_id = a.id
  LEFT JOIN google_ads_api.campaign_metrics m 
    ON m.campaign_id = c.id 
    AND m.date BETWEEN p_start_date AND p_end_date
  WHERE a.customer_id = p_customer_id;
$$;

-- Public wrapper functions for PostgREST access
CREATE OR REPLACE FUNCTION public.google_ads_get_accounts()
RETURNS TABLE (
  id INTEGER,
  customer_id TEXT,
  descriptive_name TEXT,
  currency_code TEXT,
  time_zone TEXT,
  campaign_count BIGINT,
  updated_at TIMESTAMPTZ
) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = 'google_ads_api', 'public'
AS $$
  SELECT * FROM google_ads_api.get_accounts();
$$;

CREATE OR REPLACE FUNCTION public.google_ads_get_campaigns(
  p_customer_id TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL
)
RETURNS TABLE (
  campaign_id TEXT,
  name TEXT,
  status TEXT,
  type TEXT,
  budget_amount_micros BIGINT,
  impressions BIGINT,
  clicks BIGINT,
  cost_micros BIGINT,
  conversions FLOAT,
  conversion_value FLOAT,
  ctr FLOAT,
  cpc_micros FLOAT,
  cpa_micros FLOAT,
  roas FLOAT
) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = 'google_ads_api', 'public'
AS $$
  SELECT * FROM google_ads_api.get_campaigns(
    p_customer_id,
    COALESCE(p_start_date, (CURRENT_DATE - INTERVAL '30 days')::DATE),
    COALESCE(p_end_date, CURRENT_DATE)
  );
$$;

CREATE OR REPLACE FUNCTION public.google_ads_get_insights(
  p_customer_id TEXT,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL
)
RETURNS TABLE (
  total_impressions BIGINT,
  total_clicks BIGINT,
  total_cost_micros BIGINT,
  total_conversions FLOAT,
  total_conversion_value FLOAT,
  avg_ctr FLOAT,
  avg_cpc_micros FLOAT,
  avg_cpa_micros FLOAT,
  overall_roas FLOAT,
  active_campaigns BIGINT,
  total_budget_micros BIGINT
) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = 'google_ads_api', 'public'
AS $$
  SELECT * FROM google_ads_api.get_insights(
    p_customer_id,
    COALESCE(p_start_date, (CURRENT_DATE - INTERVAL '30 days')::DATE),
    COALESCE(p_end_date, CURRENT_DATE)
  );
$$;

-- Add API key for google-ads GPT
INSERT INTO public.gpt_api_keys (
  gpt_name,
  api_key,
  allowed_schemas,
  rate_limit_per_minute
)
VALUES (
  'google-ads',
  'gpt-gads-' || replace(gen_random_uuid()::text, '-', ''),
  ARRAY['google_ads_api'],
  60
)
ON CONFLICT (gpt_name) DO NOTHING;

-- Comments
COMMENT ON SCHEMA google_ads_api IS 'Google Ads API - Campaign analytics for GPT';
COMMENT ON TABLE google_ads_api.accounts IS 'Synced Google Ads accounts';
COMMENT ON TABLE google_ads_api.campaigns IS 'Campaigns per account';
COMMENT ON TABLE google_ads_api.campaign_metrics IS 'Daily campaign metrics';
