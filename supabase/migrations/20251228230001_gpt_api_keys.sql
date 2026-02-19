-- GPT API Keys table for centralized authentication
-- Each GPT has its own API key with schema-level access control
CREATE TABLE IF NOT EXISTS public.gpt_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gpt_name TEXT UNIQUE NOT NULL,
  api_key TEXT UNIQUE NOT NULL,
  allowed_schemas TEXT[] NOT NULL DEFAULT '{}',
  rate_limit_per_minute INT DEFAULT 60,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);

-- Index for fast API key lookups
CREATE INDEX IF NOT EXISTS idx_gpt_api_keys_api_key ON public.gpt_api_keys (api_key);

CREATE INDEX IF NOT EXISTS idx_gpt_api_keys_gpt_name ON public.gpt_api_keys (gpt_name);

-- RLS: Only service role can access this table
ALTER TABLE public.gpt_api_keys ENABLE ROW LEVEL SECURITY;

-- No policies = only service role can access
-- (service role bypasses RLS)
-- Add comments
COMMENT ON TABLE public.gpt_api_keys IS 'API keys for OpenAI Custom GPT Actions authentication';

COMMENT ON COLUMN public.gpt_api_keys.gpt_name IS 'Unique identifier for the GPT (e.g., buzzy-dd, google-ads)';

COMMENT ON COLUMN public.gpt_api_keys.allowed_schemas IS 'Database schemas this key can access';

COMMENT ON COLUMN public.gpt_api_keys.rate_limit_per_minute IS 'Maximum requests per minute for this key';
