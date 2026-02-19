-- GPT HubSpot Schema
-- Stores HubSpot ticket transcripts for semantic search
-- Part of GPT Platform consolidation (Phase 6)
-- Create schema
CREATE SCHEMA IF NOT EXISTS gpt_hubspot;

-- Grant usage to roles
GRANT USAGE ON SCHEMA gpt_hubspot TO anon,
authenticated,
service_role;

-- Ticket transcripts table with pgvector embeddings
CREATE TABLE gpt_hubspot.ticket_transcripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id TEXT NOT NULL UNIQUE,
  subject TEXT,
  content TEXT NOT NULL,
  embedding extensions.vector (1536),
  customer_email TEXT,
  customer_name TEXT,
  category TEXT,
  subcategory TEXT,
  priority TEXT,
  status TEXT,
  language TEXT,
  message_count INTEGER DEFAULT 0,
  hubspot_link TEXT,
  create_date TIMESTAMPTZ,
  checksum TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Create HNSW index for fast similarity search
CREATE INDEX ticket_transcripts_embedding_idx ON gpt_hubspot.ticket_transcripts USING hnsw (embedding extensions.vector_cosine_ops)
WITH
  (m = 16, ef_construction = 64);

-- Index for ticket lookups
CREATE INDEX ticket_transcripts_ticket_id_idx ON gpt_hubspot.ticket_transcripts (ticket_id);

CREATE INDEX ticket_transcripts_category_idx ON gpt_hubspot.ticket_transcripts (category);

CREATE INDEX ticket_transcripts_create_date_idx ON gpt_hubspot.ticket_transcripts (create_date DESC);

-- Grant permissions
GRANT ALL ON gpt_hubspot.ticket_transcripts TO service_role;

GRANT
SELECT
  ON gpt_hubspot.ticket_transcripts TO anon,
  authenticated;

-- Match function for semantic search
CREATE OR REPLACE FUNCTION gpt_hubspot.match_tickets (
  query_embedding extensions.vector (1536),
  match_count INT DEFAULT 5,
  filter JSONB DEFAULT '{}'
) RETURNS TABLE (
  id UUID,
  ticket_id TEXT,
  subject TEXT,
  content TEXT,
  customer_name TEXT,
  category TEXT,
  subcategory TEXT,
  priority TEXT,
  message_count INTEGER,
  hubspot_link TEXT,
  create_date TIMESTAMPTZ,
  similarity FLOAT
) LANGUAGE plpgsql STABLE SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_hubspot',
  'public' AS $$
BEGIN
  RETURN QUERY
  SELECT
    t.id,
    t.ticket_id,
    t.subject,
    t.content,
    t.customer_name,
    t.category,
    t.subcategory,
    t.priority,
    t.message_count,
    t.hubspot_link,
    t.create_date,
    1 - (t.embedding <=> query_embedding) AS similarity
  FROM gpt_hubspot.ticket_transcripts t
  WHERE
    (filter->>'category' IS NULL OR t.category = filter->>'category')
    AND (filter->>'subcategory' IS NULL OR t.subcategory = filter->>'subcategory')
    AND (filter->>'priority' IS NULL OR t.priority = filter->>'priority')
    AND (filter->>'language' IS NULL OR t.language = filter->>'language')
  ORDER BY t.embedding <=> query_embedding
  LIMIT match_count;
END;
$$;

-- Public wrapper for PostgREST access
CREATE OR REPLACE FUNCTION public.match_hubspot_tickets (
  query_embedding extensions.vector (1536),
  match_count INT DEFAULT 5,
  filter JSONB DEFAULT '{}'
) RETURNS TABLE (
  id UUID,
  ticket_id TEXT,
  subject TEXT,
  content TEXT,
  customer_name TEXT,
  category TEXT,
  subcategory TEXT,
  priority TEXT,
  message_count INTEGER,
  hubspot_link TEXT,
  create_date TIMESTAMPTZ,
  similarity FLOAT
) LANGUAGE sql STABLE SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_hubspot',
  'public' AS $$
  SELECT * FROM gpt_hubspot.match_tickets(query_embedding, match_count, filter);
$$;

-- Upsert function for ingestion
CREATE OR REPLACE FUNCTION gpt_hubspot.upsert_ticket_transcript (
  p_ticket_id TEXT,
  p_subject TEXT,
  p_content TEXT,
  p_embedding extensions.vector (1536),
  p_customer_email TEXT DEFAULT NULL,
  p_customer_name TEXT DEFAULT NULL,
  p_category TEXT DEFAULT NULL,
  p_subcategory TEXT DEFAULT NULL,
  p_priority TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_language TEXT DEFAULT NULL,
  p_message_count INTEGER DEFAULT 0,
  p_hubspot_link TEXT DEFAULT NULL,
  p_create_date TIMESTAMPTZ DEFAULT NULL,
  p_checksum TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_hubspot',
  'public' AS $$
DECLARE
  result_id UUID;
BEGIN
  INSERT INTO gpt_hubspot.ticket_transcripts (
    ticket_id, subject, content, embedding,
    customer_email, customer_name, category, subcategory,
    priority, status, language, message_count,
    hubspot_link, create_date, checksum, updated_at
  )
  VALUES (
    p_ticket_id, p_subject, p_content, p_embedding,
    p_customer_email, p_customer_name, p_category, p_subcategory,
    p_priority, p_status, p_language, p_message_count,
    p_hubspot_link, p_create_date, p_checksum, NOW()
  )
  ON CONFLICT (ticket_id) DO UPDATE SET
    subject = EXCLUDED.subject,
    content = EXCLUDED.content,
    embedding = EXCLUDED.embedding,
    customer_email = EXCLUDED.customer_email,
    customer_name = EXCLUDED.customer_name,
    category = EXCLUDED.category,
    subcategory = EXCLUDED.subcategory,
    priority = EXCLUDED.priority,
    status = EXCLUDED.status,
    language = EXCLUDED.language,
    message_count = EXCLUDED.message_count,
    hubspot_link = EXCLUDED.hubspot_link,
    create_date = EXCLUDED.create_date,
    checksum = EXCLUDED.checksum,
    updated_at = NOW()
  RETURNING id INTO result_id;

  RETURN result_id;
END;
$$;

-- Add API key for HubSpot GPT
INSERT INTO
  public.gpt_api_keys (gpt_name, api_key, allowed_schemas)
VALUES
  (
    'hubspot',
    'gpt-hubspot-' || gen_random_uuid()::text,
    ARRAY['gpt_hubspot']
  )
ON CONFLICT (gpt_name) DO NOTHING;

-- Comment on schema
COMMENT ON SCHEMA gpt_hubspot IS 'HubSpot ticket transcripts for GPT semantic search';

COMMENT ON TABLE gpt_hubspot.ticket_transcripts IS 'HubSpot support ticket conversation transcripts with embeddings';
