-- Google Ads Phase 5: Internal Pattern Extraction Cron Job
-- Schedules daily extraction of patterns from top-performing assets
-- Runs at 5 AM UTC (after Google Ads sync at 4 AM)
-- Remove existing job if it exists (for idempotent migration)
SELECT
  cron.unschedule ('internal-patterns-daily')
WHERE
  EXISTS (
    SELECT
      1
    FROM
      cron.job
    WHERE
      jobname = 'internal-patterns-daily'
  );

-- Schedule the internal patterns extraction
-- Runs daily at 5 AM UTC (1 hour after Google Ads sync)
SELECT
  cron.schedule (
    'internal-patterns-daily',
    '0 5 * * *', -- 5 AM UTC daily
    $$
  SELECT net.http_post(
    url := current_setting('app.settings.supabase_url') || '/functions/v1/cron-internal-patterns',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Token', current_setting('app.settings.cron_shared_secret')
    ),
    body := jsonb_build_object(
      'ctrIndexThreshold', 1.5,
      'minImpressions', 100,
      'daysBack', 30
    )
  )
  $$
  );

-- Note: cron.job is owned by the cron extension, so we cannot add comments to it.
-- The job 'internal-patterns-daily' extracts messaging patterns from top-performing
-- ad assets (CTR index > 1.5) for the pattern library.
