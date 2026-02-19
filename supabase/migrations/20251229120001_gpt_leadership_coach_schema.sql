-- gpt_leadership_coach schema for Leadership Coach GPT (Eli)
-- Leadership playbook and employee handbook semantic search
-- Create schema
CREATE SCHEMA IF NOT EXISTS gpt_leadership_coach;

-- Documents table with pgvector
CREATE TABLE IF NOT EXISTS gpt_leadership_coach.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL, -- 'playbook' or 'handbook'
  source_id TEXT NOT NULL, -- Original filename
  title TEXT NOT NULL, -- Document title
  chunk TEXT NOT NULL, -- Text chunk content
  embedding extensions.vector (1536),
  -- Metadata for search refinement
  metadata JSONB DEFAULT '{}', -- { header, parentHeader, level, fileType }
  checksum TEXT, -- SHA256 for deduplication
  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- HNSW index for fast semantic search
CREATE INDEX IF NOT EXISTS idx_gpt_leadership_coach_documents_embedding ON gpt_leadership_coach.documents USING hnsw (embedding extensions.vector_cosine_ops);

-- Index for source filtering
CREATE INDEX IF NOT EXISTS idx_gpt_leadership_coach_documents_source ON gpt_leadership_coach.documents (source);

-- RLS: Service role only (internal GPT access)
ALTER TABLE gpt_leadership_coach.documents ENABLE ROW LEVEL SECURITY;

-- Semantic search function
CREATE OR REPLACE FUNCTION gpt_leadership_coach.match_documents (
  query_embedding extensions.vector (1536),
  match_count INT DEFAULT 5,
  filter JSONB DEFAULT '{}'
) RETURNS TABLE (
  id UUID,
  source TEXT,
  source_id TEXT,
  title TEXT,
  chunk TEXT,
  metadata JSONB,
  similarity FLOAT
) LANGUAGE sql STABLE
SET
  search_path = 'extensions',
  'gpt_leadership_coach',
  'public' AS $$
  SELECT
    d.id,
    d.source,
    d.source_id,
    d.title,
    d.chunk,
    d.metadata,
    1 - (d.embedding <=> query_embedding) AS similarity
  FROM gpt_leadership_coach.documents d
  WHERE
    (filter->>'source' IS NULL OR d.source = filter->>'source')
  ORDER BY d.embedding <=> query_embedding
  LIMIT match_count;
$$;

-- Public wrapper function for PostgREST access
CREATE OR REPLACE FUNCTION public.match_leadership_coach_documents (
  query_embedding extensions.vector (1536),
  match_count INT DEFAULT 5,
  filter JSONB DEFAULT '{}'
) RETURNS TABLE (
  id UUID,
  source TEXT,
  source_id TEXT,
  title TEXT,
  chunk TEXT,
  metadata JSONB,
  similarity FLOAT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_leadership_coach',
  'public' AS $$
  SELECT * FROM gpt_leadership_coach.match_documents(
    query_embedding,
    match_count,
    filter
  );
$$;

-- Add API key for leadership coach
INSERT INTO
  public.gpt_api_keys (
    gpt_name,
    api_key,
    allowed_schemas,
    rate_limit_per_minute
  )
VALUES
  (
    'leadership-coach',
    'gpt-coach-' || replace(gen_random_uuid()::text, '-', ''),
    ARRAY['gpt_leadership_coach'],
    60
  )
ON CONFLICT (gpt_name) DO NOTHING;

-- Comments
COMMENT ON SCHEMA gpt_leadership_coach IS 'Leadership Coach GPT - Eli executive coaching assistant';

COMMENT ON TABLE gpt_leadership_coach.documents IS 'Leadership playbook and employee handbook document chunks';

COMMENT ON FUNCTION gpt_leadership_coach.match_documents IS 'Semantic search across leadership documents';

COMMENT ON FUNCTION public.match_leadership_coach_documents IS 'Public wrapper for PostgREST access';
