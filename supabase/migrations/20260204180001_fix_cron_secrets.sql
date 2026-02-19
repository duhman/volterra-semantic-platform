-- Fix cron job authentication by updating to use hardcoded secret
-- This is necessary because app.settings.cron_shared_secret cannot be set without superuser
-- Update Google Ads daily sync to use hardcoded secret
SELECT
  cron.unschedule ('google-ads-daily-sync');

SELECT
  cron.schedule (
    'google-ads-daily-sync',
    '0 4 * * *',
    $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/cron-google-ads-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Token', 'YOUR_CRON_SECRET'
    ),
    body := jsonb_build_object(
      'days', 30,
      'skipKeywords', false,
      'syncAuctionInsights', true
    )
  );
  $$
  );

-- Update Firecrawl weekly research to use hardcoded secret
SELECT
  cron.unschedule ('firecrawl-weekly-research');

SELECT
  cron.schedule (
    'firecrawl-weekly-research',
    '0 3 * * 0',
    $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/cron-firecrawl-research',
    headers := jsonb_build_object(
      'X-Cron-Token', 'YOUR_CRON_SECRET',
      'Content-Type', 'application/json'
    ),
    body := '{"mode": "competitors"}'::jsonb
  )
  $$
  );

-- Update internal patterns cron if it exists
DO $$
BEGIN
  PERFORM cron.unschedule('internal-patterns-daily');
EXCEPTION WHEN OTHERS THEN
  -- Job doesn't exist, that's fine
END;
$$;

SELECT
  cron.schedule (
    'internal-patterns-daily',
    '0 5 * * *',
    $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/cron-internal-patterns',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Token', 'YOUR_CRON_SECRET'
    ),
    body := '{}'::jsonb
  );
  $$
  );
