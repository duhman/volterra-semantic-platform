-- Enable auction insights in google-ads-daily-sync
-- Adds syncAuctionInsights: true to the cron job body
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

SELECT
  cron.schedule (
    'google-ads-daily-sync',
    '0 4 * * *', -- Every day at 4:00 AM UTC
    $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/cron-google-ads-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Token', current_setting('app.settings.cron_shared_secret')
    ),
    body := jsonb_build_object(
      'days', 30,
      'skipKeywords', false,
      'syncAuctionInsights', true
    )
  );
  $$
  );
