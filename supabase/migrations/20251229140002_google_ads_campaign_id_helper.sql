-- Helper function to get campaign ID mapping for sync scripts
CREATE OR REPLACE FUNCTION public.google_ads_get_campaign_ids () RETURNS TABLE (id INTEGER, campaign_id TEXT) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
  SELECT id, campaign_id FROM google_ads_api.campaigns;
$$;

COMMENT ON FUNCTION public.google_ads_get_campaign_ids IS 'Get campaign internal ID to external ID mapping';
