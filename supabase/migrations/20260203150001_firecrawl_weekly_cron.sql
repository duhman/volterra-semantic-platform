-- Schedule weekly Firecrawl competitor research
-- Runs every Sunday at 3 AM UTC to avoid conflicts with other daily jobs
-- First, check if the job already exists and remove it if so
DO $$
BEGIN
  PERFORM cron.unschedule('firecrawl-weekly-research');
EXCEPTION
  WHEN OTHERS THEN
    -- Job doesn't exist, that's fine
    NULL;
END $$;

-- Schedule the new job
SELECT
  cron.schedule (
    'firecrawl-weekly-research',
    '0 3 * * 0', -- Every Sunday at 03:00 UTC
    $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/cron-firecrawl-research',
    headers := jsonb_build_object(
      'X-Cron-Token', current_setting('app.settings.cron_shared_secret'),
      'Content-Type', 'application/json'
    ),
    body := '{"mode": "competitors"}'::jsonb
  )
  $$
  );

-- Add comment for documentation
COMMENT ON EXTENSION pg_cron IS 'Job scheduler for PostgreSQL - includes firecrawl-weekly-research for competitor intelligence';
