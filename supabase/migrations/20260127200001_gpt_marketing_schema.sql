-- GPT Marketing Assistant schema
-- Semantic search over brand guidelines, articles, and marketing materials
-- with auto-translation support for NO/SE/DK/DE/EN markets
-- 1. Create schema
CREATE SCHEMA IF NOT EXISTS gpt_marketing;

-- 2. Create documents table
CREATE TABLE gpt_marketing.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name TEXT NOT NULL, -- Source PDF file name
  content_type TEXT NOT NULL, -- brand_guidelines | articles | email | linkedin | dictionary | personas
  target_audience TEXT[] DEFAULT '{}', -- board_members | end_users | investors | internal
  language TEXT NOT NULL DEFAULT 'en', -- en | no (source language)
  title TEXT, -- Section/chunk title
  content TEXT NOT NULL, -- Full text content
  embedding extensions.vector (1536), -- OpenAI text-embedding-3-small
  theme_tags TEXT[] DEFAULT '{}', -- Topic tags for filtering
  chunk_index INTEGER DEFAULT 0, -- Order within document
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Create indexes
CREATE INDEX documents_content_type_idx ON gpt_marketing.documents (content_type);

CREATE INDEX documents_language_idx ON gpt_marketing.documents (language);

CREATE INDEX documents_file_name_idx ON gpt_marketing.documents (file_name);

-- HNSW index for fast similarity search
CREATE INDEX documents_embedding_idx ON gpt_marketing.documents USING hnsw (embedding vector_cosine_ops)
WITH
  (m = 16, ef_construction = 64);

-- 4. Create updated_at trigger
CREATE OR REPLACE FUNCTION gpt_marketing.set_updated_at () RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER documents_updated_at BEFORE
UPDATE ON gpt_marketing.documents FOR EACH ROW
EXECUTE FUNCTION gpt_marketing.set_updated_at ();

-- 5. Create match_documents function
CREATE OR REPLACE FUNCTION gpt_marketing.match_documents (
  query_embedding extensions.vector (1536),
  match_count INTEGER DEFAULT 5,
  filter_content_type TEXT DEFAULT NULL,
  filter_language TEXT DEFAULT NULL
) RETURNS TABLE (
  id UUID,
  file_name TEXT,
  content_type TEXT,
  title TEXT,
  content TEXT,
  language TEXT,
  theme_tags TEXT[],
  similarity FLOAT
) LANGUAGE plpgsql STABLE
SET
  search_path = 'extensions',
  'gpt_marketing',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    d.id,
    d.file_name,
    d.content_type,
    d.title,
    d.content,
    d.language,
    d.theme_tags,
    1 - (d.embedding <=> query_embedding) AS similarity
  FROM gpt_marketing.documents d
  WHERE d.embedding IS NOT NULL
    AND (filter_content_type IS NULL OR d.content_type = filter_content_type)
    AND (filter_language IS NULL OR d.language = filter_language)
  ORDER BY d.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- 6. Create public wrapper (PostgREST accessible)
CREATE OR REPLACE FUNCTION public.match_marketing_documents (
  query_embedding extensions.vector (1536),
  match_count INTEGER DEFAULT 5,
  filter_content_type TEXT DEFAULT NULL,
  filter_language TEXT DEFAULT NULL
) RETURNS TABLE (
  id UUID,
  file_name TEXT,
  content_type TEXT,
  title TEXT,
  content TEXT,
  language TEXT,
  theme_tags TEXT[],
  similarity FLOAT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_marketing',
  'public' AS $$
  SELECT * FROM gpt_marketing.match_documents(
    query_embedding,
    match_count,
    filter_content_type,
    filter_language
  );
$$;

-- 7. Create upsert function for ingestion
CREATE OR REPLACE FUNCTION public.upsert_marketing_document (
  p_file_name TEXT,
  p_content_type TEXT,
  p_title TEXT,
  p_content TEXT,
  p_embedding TEXT, -- Vector as string "[0.1,0.2,...]"
  p_language TEXT DEFAULT 'en',
  p_target_audience TEXT[] DEFAULT '{}',
  p_theme_tags TEXT[] DEFAULT '{}',
  p_chunk_index INTEGER DEFAULT 0
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_marketing',
  'public' AS $$
DECLARE
  result_id UUID;
BEGIN
  INSERT INTO gpt_marketing.documents (
    file_name, content_type, title, content, embedding,
    language, target_audience, theme_tags, chunk_index
  ) VALUES (
    p_file_name, p_content_type, p_title, p_content, p_embedding::vector,
    p_language, p_target_audience, p_theme_tags, p_chunk_index
  )
  RETURNING id INTO result_id;

  RETURN result_id;
END;
$$;

-- 8. Add API key for Marketing GPT
INSERT INTO
  public.gpt_api_keys (gpt_name, api_key, allowed_schemas)
VALUES
  (
    'marketing',
    'gpt-mktg-' || replace(gen_random_uuid()::text, '-', ''),
    ARRAY['gpt_marketing']
  )
ON CONFLICT (gpt_name) DO NOTHING;

-- 9. Grant permissions
GRANT USAGE ON SCHEMA gpt_marketing TO anon,
authenticated,
service_role;

GRANT ALL ON ALL TABLES IN SCHEMA gpt_marketing TO service_role;

GRANT
SELECT
  ON ALL TABLES IN SCHEMA gpt_marketing TO anon,
  authenticated;

-- 10. Add comments
COMMENT ON SCHEMA gpt_marketing IS 'GPT Marketing Assistant - semantic search over brand guidelines and marketing materials';

COMMENT ON TABLE gpt_marketing.documents IS 'Marketing documents chunked for semantic search with embeddings';

COMMENT ON FUNCTION public.match_marketing_documents IS 'Semantic search over marketing documents with optional content type and language filters';
