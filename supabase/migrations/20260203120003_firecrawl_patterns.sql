-- Google Ads Phase 4: Firecrawl Competitor Intelligence
-- Stores competitor landing page insights and extracted messaging patterns
-- with pgvector embeddings for semantic pattern matching.
-- Ensure pgvector extension is enabled (if not already)
CREATE EXTENSION IF NOT EXISTS vector
WITH
  SCHEMA extensions;

-- Set search_path to include extensions for vector type
SET
  search_path = 'extensions',
  'google_ads_api',
  'public';

-- 1. Competitor landing page insights from Firecrawl
CREATE TABLE IF NOT EXISTS google_ads_api.competitor_insights (
  id SERIAL PRIMARY KEY,
  url TEXT NOT NULL,
  domain TEXT NOT NULL,
  scraped_at TIMESTAMPTZ DEFAULT NOW(),
  scraped_date DATE DEFAULT CURRENT_DATE, -- Separate date column for unique constraint
  -- Extracted content
  title TEXT,
  meta_description TEXT,
  h1_headlines TEXT[],
  cta_texts TEXT[],
  value_propositions TEXT[],
  raw_content TEXT,
  -- Metadata
  market TEXT CHECK (market IN ('NO', 'SE', 'GLOBAL')), -- Norway, Sweden, or global
  is_competitor BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  -- Unique per URL per day (allow re-scraping)
  UNIQUE (url, scraped_date)
);

-- 2. Extracted messaging patterns with embeddings
CREATE TABLE IF NOT EXISTS google_ads_api.ad_patterns (
  id SERIAL PRIMARY KEY,
  -- Pattern classification
  pattern_type TEXT NOT NULL CHECK (
    pattern_type IN (
      'cta', -- Call-to-action patterns
      'benefit', -- Value proposition / benefit statements
      'urgency', -- Urgency/scarcity language
      'social_proof', -- Testimonials, reviews, trust signals
      'price', -- Pricing-related messaging
      'feature' -- Product/service feature highlights
    )
  ),
  pattern_text TEXT NOT NULL,
  -- Source tracking
  source_type TEXT NOT NULL CHECK (
    source_type IN (
      'internal_top_performer', -- From our own top-performing assets
      'competitor', -- Extracted from competitor pages
      'industry_research' -- From general industry research
    )
  ),
  source_url TEXT, -- URL if from competitor/research
  source_asset_id TEXT, -- Asset ID if from internal top performer
  -- Scope
  customer_id TEXT, -- NULL for competitor/industry patterns
  market TEXT CHECK (
    market IS NULL
    OR market IN ('NO', 'SE')
  ), -- NULL = both markets
  -- Performance metrics (only for internal patterns)
  avg_ctr_index NUMERIC, -- Average CTR index when this pattern was used
  occurrence_count INTEGER DEFAULT 1, -- How many times this pattern appears
  confidence_score NUMERIC DEFAULT 0.8 CHECK (confidence_score BETWEEN 0 AND 1),
  -- Embedding for semantic search
  embedding vector (1536),
  -- Status
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_competitor_insights_domain ON google_ads_api.competitor_insights (domain);

CREATE INDEX IF NOT EXISTS idx_competitor_insights_market ON google_ads_api.competitor_insights (market);

CREATE INDEX IF NOT EXISTS idx_competitor_insights_scraped ON google_ads_api.competitor_insights (scraped_at DESC);

CREATE INDEX IF NOT EXISTS idx_ad_patterns_type ON google_ads_api.ad_patterns (pattern_type, is_active);

CREATE INDEX IF NOT EXISTS idx_ad_patterns_source ON google_ads_api.ad_patterns (source_type, is_active);

CREATE INDEX IF NOT EXISTS idx_ad_patterns_market ON google_ads_api.ad_patterns (market)
WHERE
  market IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ad_patterns_customer ON google_ads_api.ad_patterns (customer_id)
WHERE
  customer_id IS NOT NULL;

-- HNSW index for fast semantic search on patterns
CREATE INDEX IF NOT EXISTS idx_ad_patterns_embedding ON google_ads_api.ad_patterns USING hnsw (embedding vector_cosine_ops);

-- Enable RLS
ALTER TABLE google_ads_api.competitor_insights ENABLE ROW LEVEL SECURITY;

ALTER TABLE google_ads_api.ad_patterns ENABLE ROW LEVEL SECURITY;

-- 3. Pattern matching function using pgvector
CREATE OR REPLACE FUNCTION google_ads_api.match_patterns (
  query_embedding vector (1536),
  p_pattern_type TEXT DEFAULT NULL,
  p_source_type TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL,
  match_count INTEGER DEFAULT 10
) RETURNS TABLE (
  id INTEGER,
  pattern_type TEXT,
  pattern_text TEXT,
  source_type TEXT,
  source_url TEXT,
  avg_ctr_index NUMERIC,
  occurrence_count INTEGER,
  confidence_score NUMERIC,
  similarity FLOAT
) LANGUAGE plpgsql STABLE
SET
  search_path = 'extensions',
  'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    p.pattern_type,
    p.pattern_text,
    p.source_type,
    p.source_url,
    p.avg_ctr_index,
    p.occurrence_count,
    p.confidence_score,
    1 - (p.embedding <=> query_embedding) AS similarity
  FROM google_ads_api.ad_patterns p
  WHERE p.is_active = true
    AND p.embedding IS NOT NULL
    AND (p_pattern_type IS NULL OR p.pattern_type = p_pattern_type)
    AND (p_source_type IS NULL OR p.source_type = p_source_type)
    AND (p_market IS NULL OR p.market IS NULL OR p.market = p_market)
  ORDER BY p.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- 4. Get patterns by type with aggregated stats
CREATE OR REPLACE FUNCTION google_ads_api.get_patterns (
  p_pattern_type TEXT DEFAULT NULL,
  p_source_type TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL,
  p_customer_id TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50
) RETURNS TABLE (
  id INTEGER,
  pattern_type TEXT,
  pattern_text TEXT,
  source_type TEXT,
  source_url TEXT,
  avg_ctr_index NUMERIC,
  occurrence_count INTEGER,
  confidence_score NUMERIC,
  market TEXT,
  created_at TIMESTAMPTZ
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    p.pattern_type,
    p.pattern_text,
    p.source_type,
    p.source_url,
    p.avg_ctr_index,
    p.occurrence_count,
    p.confidence_score,
    p.market,
    p.created_at
  FROM google_ads_api.ad_patterns p
  WHERE p.is_active = true
    AND (p_pattern_type IS NULL OR p.pattern_type = p_pattern_type)
    AND (p_source_type IS NULL OR p.source_type = p_source_type)
    AND (p_market IS NULL OR p.market IS NULL OR p.market = p_market)
    AND (p_customer_id IS NULL OR p.customer_id IS NULL OR p.customer_id = p_customer_id)
  ORDER BY
    CASE
      WHEN p.source_type = 'internal_top_performer' THEN COALESCE(p.avg_ctr_index, 0)
      ELSE p.confidence_score
    END DESC,
    p.occurrence_count DESC
  LIMIT p_limit;
END;
$$;

-- 5. Get pattern summary stats
CREATE OR REPLACE FUNCTION google_ads_api.get_pattern_stats (
  p_customer_id TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL
) RETURNS TABLE (
  total_patterns BIGINT,
  by_type JSONB,
  by_source JSONB,
  top_internal_ctr_index NUMERIC,
  avg_competitor_confidence NUMERIC
) LANGUAGE plpgsql STABLE
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    COUNT(*)::BIGINT AS total_patterns,
    jsonb_object_agg(
      p.pattern_type,
      (SELECT COUNT(*) FROM google_ads_api.ad_patterns p2
       WHERE p2.pattern_type = p.pattern_type AND p2.is_active = true
         AND (p_market IS NULL OR p2.market IS NULL OR p2.market = p_market))
    ) AS by_type,
    jsonb_object_agg(
      p.source_type,
      (SELECT COUNT(*) FROM google_ads_api.ad_patterns p2
       WHERE p2.source_type = p.source_type AND p2.is_active = true
         AND (p_market IS NULL OR p2.market IS NULL OR p2.market = p_market))
    ) AS by_source,
    MAX(CASE WHEN p.source_type = 'internal_top_performer' THEN p.avg_ctr_index END) AS top_internal_ctr_index,
    AVG(CASE WHEN p.source_type = 'competitor' THEN p.confidence_score END) AS avg_competitor_confidence
  FROM google_ads_api.ad_patterns p
  WHERE p.is_active = true
    AND (p_customer_id IS NULL OR p.customer_id IS NULL OR p.customer_id = p_customer_id)
    AND (p_market IS NULL OR p.market IS NULL OR p.market = p_market)
  GROUP BY (1 = 1);
END;
$$;

-- 6. Upsert pattern helper
CREATE OR REPLACE FUNCTION public.google_ads_upsert_pattern (
  p_pattern_type TEXT,
  p_pattern_text TEXT,
  p_source_type TEXT,
  p_source_url TEXT DEFAULT NULL,
  p_source_asset_id TEXT DEFAULT NULL,
  p_customer_id TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL,
  p_avg_ctr_index NUMERIC DEFAULT NULL,
  p_confidence_score NUMERIC DEFAULT 0.8,
  p_embedding vector (1536) DEFAULT NULL
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  -- Try to find existing pattern with same text and type
  SELECT id INTO v_id
  FROM google_ads_api.ad_patterns
  WHERE pattern_type = p_pattern_type
    AND pattern_text = p_pattern_text
    AND (customer_id IS NOT DISTINCT FROM p_customer_id)
  LIMIT 1;

  IF v_id IS NOT NULL THEN
    -- Update existing pattern
    UPDATE google_ads_api.ad_patterns
    SET
      occurrence_count = occurrence_count + 1,
      avg_ctr_index = COALESCE(
        (avg_ctr_index * occurrence_count + COALESCE(p_avg_ctr_index, avg_ctr_index)) / (occurrence_count + 1),
        p_avg_ctr_index
      ),
      confidence_score = GREATEST(confidence_score, p_confidence_score),
      embedding = COALESCE(p_embedding, embedding),
      updated_at = NOW()
    WHERE id = v_id;
  ELSE
    -- Insert new pattern
    INSERT INTO google_ads_api.ad_patterns (
      pattern_type, pattern_text, source_type, source_url, source_asset_id,
      customer_id, market, avg_ctr_index, confidence_score, embedding
    )
    VALUES (
      p_pattern_type, p_pattern_text, p_source_type, p_source_url, p_source_asset_id,
      p_customer_id, p_market, p_avg_ctr_index, p_confidence_score, p_embedding
    )
    RETURNING id INTO v_id;
  END IF;

  RETURN v_id;
END;
$$;

-- 7. Upsert competitor insight helper
CREATE OR REPLACE FUNCTION public.google_ads_upsert_competitor_insight (
  p_url TEXT,
  p_domain TEXT,
  p_title TEXT DEFAULT NULL,
  p_meta_description TEXT DEFAULT NULL,
  p_h1_headlines TEXT[] DEFAULT NULL,
  p_cta_texts TEXT[] DEFAULT NULL,
  p_value_propositions TEXT[] DEFAULT NULL,
  p_raw_content TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL,
  p_is_competitor BOOLEAN DEFAULT true
) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
DECLARE
  v_id INTEGER;
BEGIN
  -- Use ON CONFLICT with the unique constraint on (url, scraped_date)
  INSERT INTO google_ads_api.competitor_insights (
    url, domain, scraped_date, title, meta_description, h1_headlines,
    cta_texts, value_propositions, raw_content, market, is_competitor
  )
  VALUES (
    p_url, p_domain, CURRENT_DATE, p_title, p_meta_description, p_h1_headlines,
    p_cta_texts, p_value_propositions, p_raw_content, p_market, p_is_competitor
  )
  ON CONFLICT (url, scraped_date) DO UPDATE SET
    title = COALESCE(EXCLUDED.title, google_ads_api.competitor_insights.title),
    meta_description = COALESCE(EXCLUDED.meta_description, google_ads_api.competitor_insights.meta_description),
    h1_headlines = COALESCE(EXCLUDED.h1_headlines, google_ads_api.competitor_insights.h1_headlines),
    cta_texts = COALESCE(EXCLUDED.cta_texts, google_ads_api.competitor_insights.cta_texts),
    value_propositions = COALESCE(EXCLUDED.value_propositions, google_ads_api.competitor_insights.value_propositions),
    raw_content = COALESCE(EXCLUDED.raw_content, google_ads_api.competitor_insights.raw_content),
    market = COALESCE(EXCLUDED.market, google_ads_api.competitor_insights.market)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- 8. Public wrapper for get_patterns
CREATE OR REPLACE FUNCTION public.google_ads_get_patterns (
  p_pattern_type TEXT DEFAULT NULL,
  p_source_type TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL,
  p_customer_id TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50
) RETURNS TABLE (
  id INTEGER,
  pattern_type TEXT,
  pattern_text TEXT,
  source_type TEXT,
  source_url TEXT,
  avg_ctr_index NUMERIC,
  occurrence_count INTEGER,
  confidence_score NUMERIC,
  market TEXT,
  created_at TIMESTAMPTZ
) LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY SELECT * FROM google_ads_api.get_patterns(
    p_pattern_type,
    p_source_type,
    p_market,
    p_customer_id,
    p_limit
  );
END;
$$;

-- 9. Public wrapper for get_pattern_stats
CREATE OR REPLACE FUNCTION public.google_ads_get_pattern_stats (
  p_customer_id TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL
) RETURNS TABLE (
  total_patterns BIGINT,
  by_type JSONB,
  by_source JSONB,
  top_internal_ctr_index NUMERIC,
  avg_competitor_confidence NUMERIC
) LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY SELECT * FROM google_ads_api.get_pattern_stats(
    p_customer_id,
    p_market
  );
END;
$$;

-- 10. Public wrapper for match_patterns (semantic search)
CREATE OR REPLACE FUNCTION public.google_ads_match_patterns (
  query_embedding vector (1536),
  p_pattern_type TEXT DEFAULT NULL,
  p_source_type TEXT DEFAULT NULL,
  p_market TEXT DEFAULT NULL,
  match_count INTEGER DEFAULT 10
) RETURNS TABLE (
  id INTEGER,
  pattern_type TEXT,
  pattern_text TEXT,
  source_type TEXT,
  source_url TEXT,
  avg_ctr_index NUMERIC,
  occurrence_count INTEGER,
  confidence_score NUMERIC,
  similarity FLOAT
) LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'extensions',
  'google_ads_api',
  'public' AS $$
BEGIN
  RETURN QUERY SELECT * FROM google_ads_api.match_patterns(
    query_embedding,
    p_pattern_type,
    p_source_type,
    p_market,
    match_count
  );
END;
$$;

-- Comments
COMMENT ON TABLE google_ads_api.competitor_insights IS 'Competitor landing page content extracted via Firecrawl for messaging pattern analysis';

COMMENT ON TABLE google_ads_api.ad_patterns IS 'Extracted messaging patterns from top-performing internal assets and competitor research, with embeddings for semantic search';

COMMENT ON FUNCTION google_ads_api.match_patterns IS 'Semantic search for similar messaging patterns using pgvector';

COMMENT ON FUNCTION google_ads_api.get_patterns IS 'Get messaging patterns filtered by type, source, and market';

COMMENT ON FUNCTION google_ads_api.get_pattern_stats IS 'Get aggregated pattern statistics';

COMMENT ON FUNCTION public.google_ads_upsert_pattern IS 'Upsert a messaging pattern with deduplication by text/type';

COMMENT ON FUNCTION public.google_ads_upsert_competitor_insight IS 'Upsert competitor landing page insight';
