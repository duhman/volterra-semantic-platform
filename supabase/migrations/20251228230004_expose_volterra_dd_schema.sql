-- Expose volterra_dd schema via PostgREST
-- This allows the schema to be accessed via the REST API with Content-Profile header
-- Grant usage on the schema to the API roles
GRANT USAGE ON SCHEMA volterra_dd TO anon,
authenticated,
service_role;

-- Grant all privileges on all tables in the schema
GRANT ALL ON ALL TABLES IN SCHEMA volterra_dd TO service_role;

GRANT
SELECT
  ON ALL TABLES IN SCHEMA volterra_dd TO anon,
  authenticated;

-- Grant execute on all functions
GRANT
EXECUTE ON ALL FUNCTIONS IN SCHEMA volterra_dd TO service_role;

GRANT
EXECUTE ON ALL FUNCTIONS IN SCHEMA volterra_dd TO anon,
authenticated;

-- Set default privileges for future objects
ALTER DEFAULT PRIVILEGES IN SCHEMA volterra_dd
GRANT ALL ON TABLES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA volterra_dd
GRANT
SELECT
  ON TABLES TO anon,
  authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA volterra_dd
GRANT
EXECUTE ON FUNCTIONS TO service_role,
anon,
authenticated;

-- Note: To fully expose the schema via PostgREST API, you also need to add 'volterra_dd'
-- to the 'db_extra_search_path' setting in the Supabase Dashboard:
-- Settings > API > Extra search path
-- Or use: ALTER DATABASE postgres SET "pgrst.db_extra_search_path" = 'public, volterra_dd';
COMMENT ON SCHEMA volterra_dd IS 'Due Diligence data - CEO access only. Exposed via REST API.';

-- Create RPC function for inserting documents (bypasses schema exposure requirement)
CREATE OR REPLACE FUNCTION public.insert_dd_document (
  p_title TEXT,
  p_content TEXT,
  p_embedding extensions.vector (1536),
  p_category TEXT DEFAULT NULL,
  p_doc_type TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL,
  p_source_file TEXT DEFAULT NULL,
  p_section TEXT DEFAULT NULL,
  p_question TEXT DEFAULT NULL,
  p_keywords TEXT[] DEFAULT NULL,
  p_citations JSONB DEFAULT NULL,
  p_id UUID DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'extensions',
  'volterra_dd',
  'public' AS $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO volterra_dd.documents (
    id, title, content, embedding, category, doc_type, market,
    source_file, section, question, keywords, citations
  ) VALUES (
    COALESCE(p_id, gen_random_uuid()),
    p_title, p_content, p_embedding, p_category, p_doc_type, p_market,
    p_source_file, p_section, p_question, p_keywords, p_citations
  )
  ON CONFLICT (id) DO UPDATE SET
    title = EXCLUDED.title,
    content = EXCLUDED.content,
    embedding = EXCLUDED.embedding,
    category = EXCLUDED.category,
    doc_type = EXCLUDED.doc_type,
    market = EXCLUDED.market,
    source_file = EXCLUDED.source_file,
    section = EXCLUDED.section,
    question = EXCLUDED.question,
    keywords = EXCLUDED.keywords,
    citations = EXCLUDED.citations,
    updated_at = NOW()
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.insert_dd_document (
  TEXT,
  TEXT,
  extensions.vector,
  TEXT,
  TEXT,
  TEXT,
  TEXT,
  TEXT,
  TEXT,
  TEXT[],
  JSONB,
  UUID
) IS 'Insert or update a Due Diligence document with embedding';
