-- Switch google-ads-daily-sync to use X-Cron-Token header.
-- IMPORTANT: Replace __CRON_SHARED_SECRET__ before applying this migration.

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
      'X-Cron-Token', '__CRON_SHARED_SECRET__'
    ),
    body := jsonb_build_object('days', 30, 'skipKeywords', false)
  );
  $$
  );
