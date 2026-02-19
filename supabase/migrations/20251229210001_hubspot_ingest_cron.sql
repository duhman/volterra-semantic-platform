-- Schedule daily HubSpot ticket ingestion via pg_cron
-- Runs at 2:00 AM UTC every day
-- Note: pg_cron and pg_net extensions are pre-installed on Supabase Cloud
-- Remove existing job if exists (idempotent)
SELECT
  cron.unschedule ('hubspot-daily-ingest')
WHERE
  EXISTS (
    SELECT
      1
    FROM
      cron.job
    WHERE
      jobname = 'hubspot-daily-ingest'
  );

-- Schedule the cron job
SELECT
  cron.schedule (
    'hubspot-daily-ingest',
    '0 2 * * *', -- Every day at 2:00 AM UTC
    $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/cron-hubspot-ingest',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('supabase.service_role_key', true)
    ),
    body := jsonb_build_object('hours', 48)
  );
  $$
  );
