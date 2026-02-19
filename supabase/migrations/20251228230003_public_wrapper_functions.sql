-- Public wrapper functions for multi-schema RPC calls
-- PostgREST only exposes public schema by default, so we create wrappers
-- Wrapper for volterra_dd.match_documents
CREATE OR REPLACE FUNCTION public.match_dd_documents (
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
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'extensions',
  'volterra_dd',
  'public' AS $$
  SELECT * FROM volterra_dd.match_documents(
    query_embedding,
    match_count,
    filter_market,
    filter_category
  );
$$;

COMMENT ON FUNCTION public.match_dd_documents IS 'Public wrapper for volterra_dd.match_documents - Due Diligence semantic search';
