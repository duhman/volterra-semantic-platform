-- Alter Leadership Coach schema to use 3072 dimensions (text-embedding-3-large)
-- The source data uses text-embedding-3-large embeddings, so we adapt to match
-- Drop and recreate the table (easier than altering vector column)
DROP TABLE IF EXISTS gpt_leadership_coach.documents CASCADE;

-- Recreate documents table with 3072 dimensions
CREATE TABLE gpt_leadership_coach.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL, -- 'playbook' or 'handbook'
  source_id TEXT NOT NULL, -- Original filename
  title TEXT NOT NULL, -- Document title
  chunk TEXT NOT NULL, -- Text chunk content
  embedding extensions.vector (3072), -- text-embedding-3-large
  metadata JSONB DEFAULT '{}', -- { header, parentHeader, level, fileType }
  checksum TEXT, -- SHA256 for deduplication
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Note: pgvector indexes (HNSW/IVFFlat) limited to 2000 dims
-- For small datasets (<100 docs) brute-force search is acceptable
-- Consider dimensionality reduction for larger datasets
-- Index for source filtering
CREATE INDEX idx_gpt_leadership_coach_documents_source ON gpt_leadership_coach.documents (source);

-- RLS: Service role only
ALTER TABLE gpt_leadership_coach.documents ENABLE ROW LEVEL SECURITY;

-- Update match function to use 3072 dimensions
CREATE OR REPLACE FUNCTION gpt_leadership_coach.match_documents (
  query_embedding extensions.vector (3072),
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

-- Update public wrapper function
CREATE OR REPLACE FUNCTION public.match_leadership_coach_documents (
  query_embedding extensions.vector (3072),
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

-- Update insert helper function for 3072 dimensions
CREATE OR REPLACE FUNCTION public.insert_leadership_coach_document (
  p_source TEXT,
  p_source_id TEXT,
  p_title TEXT,
  p_chunk TEXT,
  p_embedding extensions.vector (3072),
  p_metadata JSONB DEFAULT '{}',
  p_checksum TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_leadership_coach',
  'public' AS $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO gpt_leadership_coach.documents (source, source_id, title, chunk, embedding, metadata, checksum)
  VALUES (p_source, p_source_id, p_title, p_chunk, p_embedding, p_metadata, p_checksum)
  ON CONFLICT (id) DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION gpt_leadership_coach.match_documents IS 'Semantic search with 3072-dim embeddings (text-embedding-3-large)';
