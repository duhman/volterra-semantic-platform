-- Leadership Coach Seed Data
--
-- This migration originally contained seed data for the leadership coach
-- knowledge base (leadership playbook excerpts, employee handbook sections).
--
-- Seed data has been removed from this public repository.
-- To populate, use the ingestion pipeline in src/ with your own documents.
--
-- Schema: gpt_leadership_coach
-- Table: documents (source, source_id, title, chunk, embedding, metadata, checksum)
SELECT
  'Leadership coach data migration - seed data removed for public repository' AS notice;
