-- Public wrapper for upsert_ticket_transcript
-- Allows calling from PostgREST without exposing the gpt_hubspot schema
CREATE OR REPLACE FUNCTION public.upsert_ticket_transcript (
  p_ticket_id TEXT,
  p_subject TEXT,
  p_content TEXT,
  p_embedding extensions.vector (1536),
  p_category TEXT DEFAULT NULL,
  p_priority TEXT DEFAULT NULL,
  p_message_count INTEGER DEFAULT 0,
  p_hubspot_link TEXT DEFAULT NULL,
  p_create_date TIMESTAMPTZ DEFAULT NULL,
  p_checksum TEXT DEFAULT NULL
) RETURNS UUID LANGUAGE sql SECURITY DEFINER
SET
  search_path = 'extensions',
  'gpt_hubspot',
  'public' AS $$
  SELECT gpt_hubspot.upsert_ticket_transcript(
    p_ticket_id, p_subject, p_content, p_embedding,
    NULL, NULL, p_category, NULL, p_priority, NULL, NULL,
    p_message_count, p_hubspot_link, p_create_date, p_checksum
  );
$$;
