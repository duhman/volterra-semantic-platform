-- Google Ads Phase 5: Competitor Gap Analysis Function
-- Finds competitor patterns that don't have close internal matches
-- Uses pgvector cosine similarity to identify messaging gaps
SET
  search_path = 'extensions',
  'google_ads_api',
  'public';

-- Find competitor patterns with no close internal match
CREATE OR REPLACE FUNCTION google_ads_api.find_pattern_gaps (
  p_pattern_type TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL,
  p_customer_id TEXT DEFAULT NULL,
  p_similarity_threshold NUMERIC DEFAULT 0.85,
  p_limit INTEGER DEFAULT 20
) RETURNS TABLE (
  id INTEGER,
  pattern_type TEXT,
  pattern_text TEXT,
  source_url TEXT,
  market TEXT,
  occurrence_count INTEGER,
  confidence_score NUMERIC,
  closest_internal_text TEXT,
  closest_similarity FLOAT
) LANGUAGE plpgsql STABLE
SET
  search_path = 'extensions',
  'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  WITH competitor_patterns AS (
    -- Get all competitor patterns with embeddings
    SELECT
      p.id,
      p.pattern_type,
      p.pattern_text,
      p.source_url,
      p.market,
      p.occurrence_count,
      p.confidence_score,
      p.embedding
    FROM google_ads_api.ad_patterns p
    WHERE p.is_active = true
      AND p.source_type = 'competitor'
      AND p.embedding IS NOT NULL
      AND (p_pattern_type IS NULL OR p.pattern_type = p_pattern_type)
      AND (p_market IS NULL OR p.market IS NULL OR p.market = p_market)
  ),
  internal_patterns AS (
    -- Get all internal top performer patterns with embeddings
    SELECT
      ip.id,
      ip.pattern_text,
      ip.embedding
    FROM google_ads_api.ad_patterns ip
    WHERE ip.is_active = true
      AND ip.source_type = 'internal_top_performer'
      AND ip.embedding IS NOT NULL
      AND (p_customer_id IS NULL OR ip.customer_id IS NULL OR ip.customer_id = p_customer_id)
      AND (p_market IS NULL OR ip.market IS NULL OR ip.market = p_market)
  ),
  gaps AS (
    -- For each competitor pattern, find the closest internal match
    SELECT
      cp.id,
      cp.pattern_type,
      cp.pattern_text,
      cp.source_url,
      cp.market,
      cp.occurrence_count,
      cp.confidence_score,
      closest.pattern_text AS closest_internal_text,
      closest.similarity AS closest_similarity
    FROM competitor_patterns cp
    LEFT JOIN LATERAL (
      SELECT
        ip.pattern_text,
        1 - (cp.embedding <=> ip.embedding) AS similarity
      FROM internal_patterns ip
      ORDER BY cp.embedding <=> ip.embedding
      LIMIT 1
    ) closest ON true
    -- Filter to patterns where closest match is below threshold (or no match at all)
    WHERE closest.similarity IS NULL OR closest.similarity < p_similarity_threshold
  )
  SELECT
    g.id,
    g.pattern_type,
    g.pattern_text,
    g.source_url,
    g.market,
    g.occurrence_count,
    g.confidence_score,
    g.closest_internal_text,
    g.closest_similarity
  FROM gaps g
  ORDER BY
    g.occurrence_count DESC NULLS LAST,
    g.confidence_score DESC NULLS LAST
  LIMIT p_limit;
END;
$$;

-- Public wrapper for gap analysis
CREATE OR REPLACE FUNCTION public.google_ads_find_pattern_gaps (
  p_pattern_type TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL,
  p_customer_id TEXT DEFAULT NULL,
  p_similarity_threshold NUMERIC DEFAULT 0.85,
  p_limit INTEGER DEFAULT 20
) RETURNS TABLE (
  id INTEGER,
  pattern_type TEXT,
  pattern_text TEXT,
  source_url TEXT,
  market TEXT,
  occurrence_count INTEGER,
  confidence_score NUMERIC,
  closest_internal_text TEXT,
  closest_similarity FLOAT
) LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'extensions',
  'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY SELECT * FROM google_ads_api.find_pattern_gaps(
    p_pattern_type,
    p_market,
    p_customer_id,
    p_similarity_threshold,
    p_limit
  );
END;
$$;

-- Grant execute permissions
GRANT
EXECUTE ON FUNCTION public.google_ads_find_pattern_gaps TO service_role,
anon;

COMMENT ON FUNCTION google_ads_api.find_pattern_gaps IS 'Find competitor messaging patterns that have no close internal match (below similarity threshold)';

COMMENT ON FUNCTION public.google_ads_find_pattern_gaps IS 'Public wrapper for competitor gap analysis';
