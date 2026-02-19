-- GPT Slack Insights schema
-- Migrated from OpenAI Vector Store to pgvector
-- 1. Create schema
CREATE SCHEMA IF NOT EXISTS gpt_slack_insights;

-- 2. Create threads table
CREATE TABLE gpt_slack_insights.threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_ts TEXT NOT NULL UNIQUE, -- Slack thread timestamp (e.g., "1734567890.123456")
  channel_id TEXT NOT NULL, -- Slack channel ID (e.g., "YOUR_SLACK_CHANNEL_ID")
  channel_name TEXT NOT NULL, -- Channel display name (e.g., "#help-me-platform")
  content TEXT NOT NULL, -- Full thread content (rendered text)
  embedding extensions.vector (1536), -- OpenAI text-embedding-3-small
  participants TEXT[] DEFAULT '{}', -- Array of user IDs/names
  root_author TEXT, -- Thread starter
  message_count INTEGER DEFAULT 0, -- Number of messages in thread
  date_start TIMESTAMPTZ, -- First message timestamp
  date_end TIMESTAMPTZ, -- Last message timestamp
  slack_link TEXT, -- Slack permalink
  checksum TEXT, -- Content hash for change detection
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Create indexes
CREATE INDEX threads_channel_id_idx ON gpt_slack_insights.threads (channel_id);

CREATE INDEX threads_date_start_idx ON gpt_slack_insights.threads (date_start DESC);

CREATE INDEX threads_updated_at_idx ON gpt_slack_insights.threads (updated_at DESC);

-- Note: HNSW index limited to 2000 dimensions, using brute-force for 1536 is fast enough
-- For larger datasets, consider adding HNSW index:
-- CREATE INDEX threads_embedding_idx ON gpt_slack_insights.threads
--   USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);
-- 4. Create updated_at trigger
CREATE OR REPLACE FUNCTION gpt_slack_insights.set_updated_at () RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER threads_updated_at BEFORE
UPDATE ON gpt_slack_insights.threads FOR EACH ROW
EXECUTE FUNCTION gpt_slack_insights.set_updated_at ();

-- 5. Create match_threads function
CREATE OR REPLACE FUNCTION gpt_slack_insights.match_threads (
  query_embedding extensions.vector (1536),
  match_count INTEGER DEFAULT 5,
  filter JSONB DEFAULT '{}'
) RETURNS TABLE (
  id UUID,
  thread_ts TEXT,
  channel_id TEXT,
  channel_name TEXT,
  content TEXT,
  participants TEXT[],
  root_author TEXT,
  message_count INTEGER,
  date_start TIMESTAMPTZ,
  date_end TIMESTAMPTZ,
  slack_link TEXT,
  similarity FLOAT
) LANGUAGE plpgsql STABLE
SET
  search_path = 'extensions',
  'gpt_slack_insights',
  'public' AS $$
DECLARE
    filter_channel_id TEXT;
BEGIN
    -- Extract optional channel filter
    filter_channel_id := filter->>'channel_id';

    RETURN QUERY
    SELECT
        t.id,
        t.thread_ts,
        t.channel_id,
        t.channel_name,
        t.content,
        t.participants,
        t.root_author,
        t.message_count,
        t.date_start,
        t.date_end,
        t.slack_link,
        1 - (t.embedding <=> query_embedding) AS similarity
    FROM gpt_slack_insights.threads t
    WHERE t.embedding IS NOT NULL
      AND (filter_channel_id IS NULL OR t.channel_id = filter_channel_id)
    ORDER BY t.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

-- 6. Create public wrapper (PostgREST accessible)
CREATE OR REPLACE FUNCTION public.match_slack_threads (
  query_embedding extensions.vector (1536),
  match_count INTEGER DEFAULT 5,
  filter JSONB DEFAULT '{}'
) RETURNS TABLE (
  id UUID,
  thread_ts TEXT,
  channel_id TEXT,
  channel_name TEXT,
  content TEXT,
  participants TEXT[],
  root_author TEXT,
  message_count INTEGER,
  date_start TIMESTAMPTZ,
  date_end TIMESTAMPTZ,
  slack_link TEXT,
  similarity FLOAT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_slack_insights',
  'public' AS $$
    SELECT * FROM gpt_slack_insights.match_threads(query_embedding, match_count, filter);
$$;

-- 7. Create upsert function for ingestion
CREATE OR REPLACE FUNCTION public.upsert_slack_thread (
  p_thread_ts TEXT,
  p_channel_id TEXT,
  p_channel_name TEXT,
  p_content TEXT,
  p_embedding TEXT, -- Vector as string "[0.1,0.2,...]"
  p_participants TEXT[],
  p_root_author TEXT,
  p_message_count INTEGER,
  p_date_start TIMESTAMPTZ,
  p_date_end TIMESTAMPTZ,
  p_slack_link TEXT,
  p_checksum TEXT
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_slack_insights',
  'public' AS $$
DECLARE
    result_id UUID;
BEGIN
    INSERT INTO gpt_slack_insights.threads (
        thread_ts, channel_id, channel_name, content, embedding,
        participants, root_author, message_count, date_start, date_end,
        slack_link, checksum
    ) VALUES (
        p_thread_ts, p_channel_id, p_channel_name, p_content, p_embedding::vector,
        p_participants, p_root_author, p_message_count, p_date_start, p_date_end,
        p_slack_link, p_checksum
    )
    ON CONFLICT (thread_ts) DO UPDATE SET
        channel_id = EXCLUDED.channel_id,
        channel_name = EXCLUDED.channel_name,
        content = EXCLUDED.content,
        embedding = EXCLUDED.embedding,
        participants = EXCLUDED.participants,
        root_author = EXCLUDED.root_author,
        message_count = EXCLUDED.message_count,
        date_start = EXCLUDED.date_start,
        date_end = EXCLUDED.date_end,
        slack_link = EXCLUDED.slack_link,
        checksum = EXCLUDED.checksum,
        updated_at = NOW()
    RETURNING id INTO result_id;

    RETURN result_id;
END;
$$;

-- 8. Add API key for Slack Insights GPT
INSERT INTO
  public.gpt_api_keys (gpt_name, api_key, allowed_schemas)
VALUES
  (
    'slack-insights',
    'gpt-slack-' || replace(gen_random_uuid()::text, '-', ''),
    ARRAY['gpt_slack_insights']
  )
ON CONFLICT (gpt_name) DO NOTHING;

-- 9. Grant permissions
GRANT USAGE ON SCHEMA gpt_slack_insights TO anon,
authenticated,
service_role;

GRANT ALL ON ALL TABLES IN SCHEMA gpt_slack_insights TO service_role;

GRANT
SELECT
  ON ALL TABLES IN SCHEMA gpt_slack_insights TO anon,
  authenticated;

COMMENT ON SCHEMA gpt_slack_insights IS 'GPT Slack Insights - semantic search over help-me-platform threads';

COMMENT ON TABLE gpt_slack_insights.threads IS 'Indexed Slack threads from #help-me-platform channel';
