-- Helper function to insert documents into gpt_leadership_coach schema
CREATE OR REPLACE FUNCTION public.insert_leadership_coach_document(
  p_source TEXT,
  p_source_id TEXT,
  p_title TEXT,
  p_chunk TEXT,
  p_embedding extensions.vector(1536),
  p_metadata JSONB DEFAULT '{}',
  p_checksum TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = 'extensions', 'gpt_leadership_coach', 'public'
AS $$
DECLARE
  new_id UUID;
BEGIN
  INSERT INTO gpt_leadership_coach.documents (source, source_id, title, chunk, embedding, metadata, checksum)
  VALUES (p_source, p_source_id, p_title, p_chunk, p_embedding, p_metadata, p_checksum)
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

COMMENT ON FUNCTION public.insert_leadership_coach_document IS 'Public wrapper to insert documents into gpt_leadership_coach schema';
