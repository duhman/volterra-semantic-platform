-- Fix insert function to accept TEXT ID and generate UUID if needed
DROP FUNCTION IF EXISTS public.insert_dd_document (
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
);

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
  p_id TEXT DEFAULT NULL -- Changed from UUID to TEXT
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'extensions',
  'volterra_dd',
  'public' AS $$
DECLARE
  v_id UUID;
BEGIN
  -- Generate deterministic UUID from text ID or use random UUID
  IF p_id IS NOT NULL THEN
    v_id := uuid_generate_v5(uuid_generate_v4(), p_id);
  ELSE
    v_id := gen_random_uuid();
  END IF;

  INSERT INTO volterra_dd.documents (
    id, title, content, embedding, category, doc_type, market,
    source_file, section, question, keywords, citations
  ) VALUES (
    v_id,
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

-- Enable uuid-ossp extension for uuid_generate_v5
CREATE EXTENSION IF NOT EXISTS "uuid-ossp"
WITH
  SCHEMA extensions;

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
  TEXT
) IS 'Insert or update a Due Diligence document with embedding. Accepts TEXT ID and generates deterministic UUID.';
