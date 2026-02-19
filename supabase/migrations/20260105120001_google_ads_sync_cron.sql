-- Schedule daily Google Ads sync via pg_cron
-- Runs at 4:00 AM UTC every day (after Slack at 3am, HubSpot at 2am)
-- Syncs last 7 days to catch late-arriving conversion data
-- Note: pg_cron and pg_net extensions are pre-installed on Supabase Cloud
-- Remove existing job if exists (idempotent)
SELECT
  cron.unschedule ('google-ads-daily-sync')
WHERE
  EXISTS (
    SELECT
      1
    FROM
      cron.job
    WHERE
      jobname = 'google-ads-daily-sync'
  );

-- Schedule the cron job
SELECT
  cron.schedule (
    'google-ads-daily-sync',
    '0 4 * * *', -- Every day at 4:00 AM UTC
    $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/cron-google-ads-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('supabase.service_role_key', true)
    ),
    body := jsonb_build_object('days', 7, 'skipKeywords', false)
  );
  $$
  );

-- Add comment for documentation
COMMENT ON SCHEMA cron IS 'pg_cron scheduled jobs including google-ads-daily-sync';
