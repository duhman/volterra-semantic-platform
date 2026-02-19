-- volterra_dd schema for Due Diligence GPT (intake-form replacement)
-- CEO-only access for investor Q&A
-- Enable pgvector extension (in extensions schema)
CREATE EXTENSION IF NOT EXISTS vector
WITH
  SCHEMA extensions;

-- Create schema
CREATE SCHEMA IF NOT EXISTS volterra_dd;

-- Documents table with pgvector
CREATE TABLE IF NOT EXISTS volterra_dd.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  embedding extensions.vector (1536),
  -- Metadata
  category TEXT, -- 'investor', 'financial', 'legal', 'product', 'market'
  doc_type TEXT, -- 'qna', 'terms', 'report', 'template'
  market TEXT, -- 'NO', 'SE', 'DE', 'DK', 'all'
  source_file TEXT, -- Original filename
  section TEXT, -- Section within document
  -- Q&A specific fields (for canonical-qna.jsonl migration)
  question TEXT, -- Original question if Q&A pair
  keywords TEXT[], -- Search keywords
  citations JSONB, -- Citation references
  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- HNSW index for fast semantic search
CREATE INDEX IF NOT EXISTS idx_volterra_dd_documents_embedding ON volterra_dd.documents USING hnsw (embedding extensions.vector_cosine_ops);

-- Index for filtering
CREATE INDEX IF NOT EXISTS idx_volterra_dd_documents_category ON volterra_dd.documents (category);

CREATE INDEX IF NOT EXISTS idx_volterra_dd_documents_market ON volterra_dd.documents (market);

-- RLS: Service role only
ALTER TABLE volterra_dd.documents ENABLE ROW LEVEL SECURITY;

-- Semantic search function
CREATE OR REPLACE FUNCTION volterra_dd.match_documents (
  query_embedding extensions.vector (1536),
  match_count INT DEFAULT 5,
  filter_market TEXT DEFAULT NULL,
  filter_category TEXT DEFAULT NULL
) RETURNS TABLE (
  id UUID,
  title TEXT,
  content TEXT,
  question TEXT,
  category TEXT,
  market TEXT,
  citations JSONB,
  similarity FLOAT
) LANGUAGE sql STABLE
SET
  search_path = 'extensions',
  'volterra_dd',
  'public' AS $$
  SELECT
    d.id,
    d.title,
    d.content,
    d.question,
    d.category,
    d.market,
    d.citations,
    1 - (d.embedding <=> query_embedding) AS similarity
  FROM volterra_dd.documents d
  WHERE
    (filter_market IS NULL OR d.market = filter_market OR d.market = 'all')
    AND (filter_category IS NULL OR d.category = filter_category)
  ORDER BY d.embedding <=> query_embedding
  LIMIT match_count;
$$;

-- Comments
COMMENT ON SCHEMA volterra_dd IS 'Due Diligence data - CEO access only';

COMMENT ON TABLE volterra_dd.documents IS 'Documents and Q&A pairs for investor due diligence';

COMMENT ON FUNCTION volterra_dd.match_documents IS 'Semantic search across DD documents with optional filters';
