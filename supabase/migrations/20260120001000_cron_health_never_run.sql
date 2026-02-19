-- Extend cron health to flag never-run jobs

CREATE OR REPLACE FUNCTION public.cron_health()
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = 'cron', 'public'
AS $$
WITH last_runs AS (
  SELECT DISTINCT ON (jobid)
    jobid,
    status,
    start_time,
    end_time,
    return_message,
    EXTRACT(EPOCH FROM (COALESCE(end_time, NOW()) - start_time))::INT AS duration_seconds
  FROM cron.job_run_details
  ORDER BY jobid, start_time DESC
),
jobs AS (
  SELECT
    j.jobid,
    j.jobname,
    j.schedule,
    j.active,
    lr.status AS last_status,
    lr.start_time AS last_start_time,
    lr.end_time AS last_end_time,
    lr.duration_seconds AS last_duration_seconds,
    lr.return_message AS last_return_message
  FROM cron.job j
  LEFT JOIN last_runs lr ON lr.jobid = j.jobid
  ORDER BY j.jobname
)
SELECT jsonb_build_object(
  'checked_at', NOW(),
  'total_jobs', (SELECT COUNT(*) FROM jobs),
  'inactive_jobs', COALESCE(
    (SELECT jsonb_agg(jobname) FROM jobs WHERE active IS FALSE),
    '[]'::jsonb
  ),
  'never_run_jobs', COALESCE(
    (SELECT jsonb_agg(jobname) FROM jobs WHERE last_status IS NULL),
    '[]'::jsonb
  ),
  'has_failures', (
    EXISTS (SELECT 1 FROM jobs WHERE last_status IS NOT NULL AND last_status <> 'succeeded')
    OR EXISTS (SELECT 1 FROM jobs WHERE last_status IS NULL)
  ),
  'failed_jobs', COALESCE(
    (SELECT jsonb_agg(jobname) FROM jobs WHERE last_status IS NOT NULL AND last_status <> 'succeeded'),
    '[]'::jsonb
  ),
  'jobs', COALESCE(
    (SELECT jsonb_agg(jsonb_build_object(
      'jobid', jobid,
      'jobname', jobname,
      'schedule', schedule,
      'active', active,
      'last_status', last_status,
      'last_start_time', last_start_time,
      'last_end_time', last_end_time,
      'last_duration_seconds', last_duration_seconds,
      'last_return_message', last_return_message
    )) FROM jobs),
    '[]'::jsonb
  )
);
$$;

COMMENT ON FUNCTION public.cron_health IS 'Return cron job health summary for monitoring';
