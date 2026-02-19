-- Fix Google Ads daily sync cron auth header
-- Uses app.settings.service_role_key (preferred) with fallback to supabase.service_role_key
-- NOTE: Set the key via:
--   ALTER DATABASE postgres SET app.settings.service_role_key = '<service_role_key>';
-- Then reload config or restart connection pool.

SELECT
  cron.unschedule('google-ads-daily-sync')
WHERE
  EXISTS (
    SELECT
      1
    FROM
      cron.job
    WHERE
      jobname = 'google-ads-daily-sync'
  );

SELECT
  cron.schedule(
    'google-ads-daily-sync',
    '0 4 * * *', -- Every day at 4:00 AM UTC
    $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/cron-google-ads-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || coalesce(
        current_setting('app.settings.service_role_key', true),
        current_setting('supabase.service_role_key', true),
        ''
      )
    ),
    body := jsonb_build_object('days', 30, 'skipKeywords', false)
  );
  $$
  );
