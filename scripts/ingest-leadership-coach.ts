/**
 * Ingest Leadership Coach documents into gpt_leadership_coach schema
 *
 * Usage: npm run ingest:leadership-coach
 *
 * Migrates document chunks from the source project.
 * Re-generates embeddings with text-embedding-3-small for consistency.
 */

import "dotenv/config";
import OpenAI from "openai";
import * as fs from "fs";
import * as path from "path";
import { createHash } from "crypto";

// Configuration - source data
const SOURCE_SQL = path.join(
  process.cwd(),
  "./data/leadership-coach/ingest_data.sql",
);

// Supabase configuration
const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

interface DocumentChunk {
  source: string;
  source_id: string;
  title: string;
  chunk: string;
  metadata: Record<string, unknown>;
}

/**
 * Insert document via public RPC function (bypasses schema exposure issue)
 */
async function insertDocument(doc: {
  source: string;
  source_id: string;
  title: string;
  chunk: string;
  embedding: number[];
  metadata: Record<string, unknown>;
  checksum: string;
}): Promise<{ error: Error | null }> {
  const body = JSON.stringify({
    p_source: doc.source,
    p_source_id: doc.source_id,
    p_title: doc.title,
    p_chunk: doc.chunk,
    p_embedding: "[" + doc.embedding.join(",") + "]",
    p_metadata: doc.metadata,
    p_checksum: doc.checksum,
  });

  const response = await fetch(
    SUPABASE_URL + "/rest/v1/rpc/insert_leadership_coach_document",
    {
      method: "POST",
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + SUPABASE_KEY,
        "Content-Type": "application/json",
      },
      body,
    },
  );

  if (!response.ok) {
    const errorText = await response.text();
    try {
      const error = JSON.parse(errorText);
      return { error: new Error(error.message || "HTTP " + response.status) };
    } catch {
      return { error: new Error(errorText || "HTTP " + response.status) };
    }
  }

  return { error: null };
}

/**
 * Generate embedding for text using text-embedding-3-small
 */
async function generateEmbedding(text: string): Promise<number[]> {
  const response = await openai.embeddings.create({
    model: "text-embedding-3-small",
    input: text,
  });
  return response.data[0].embedding;
}

/**
 * Parse SQL INSERT statements to extract document chunks
 */
function parseInsertStatements(sqlContent: string): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];

  // Split by INSERT INTO and process each
  const insertBlocks = sqlContent.split(/INSERT INTO.*?VALUES\s*\(/is);

  for (const block of insertBlocks.slice(1)) {
    try {
      // Extract the values between parentheses
      // Format: 'source', 'source_id', 'title', 'chunk', '[embedding]', 'metadata', 'checksum'

      // Find source (first quoted string)
      const sourceMatch = block.match(/^'([^']+)'/);
      if (!sourceMatch) continue;
      const source = sourceMatch[1];

      // Remove source and find source_id
      let remaining = block
        .slice(sourceMatch[0].length)
        .replace(/^\s*,\s*/, "");
      const sourceIdMatch = remaining.match(/^'([^']+)'/);
      if (!sourceIdMatch) continue;
      const source_id = sourceIdMatch[1];

      // Remove source_id and find title
      remaining = remaining
        .slice(sourceIdMatch[0].length)
        .replace(/^\s*,\s*/, "");
      const titleMatch = remaining.match(/^'([^']+)'/);
      if (!titleMatch) continue;
      const title = titleMatch[1];

      // Remove title and find chunk (can be very long and contain escaped quotes)
      remaining = remaining.slice(titleMatch[0].length).replace(/^\s*,\s*/, "");

      // The chunk is surrounded by single quotes, but may contain ''
      // Find the chunk by looking for ', '[ which starts the embedding
      const chunkEndPattern = /'\s*,\s*'\[/;
      const chunkEndMatch = remaining.match(chunkEndPattern);

      if (!chunkEndMatch) continue;

      // Extract chunk text (remove leading quote)
      let chunk = remaining.slice(1, chunkEndMatch.index);
      // Unescape SQL single quotes
      chunk = chunk.replace(/''/g, "'");

      // Find metadata JSON
      const metadataStart = remaining.indexOf("', '{", chunkEndMatch.index!);
      let metadata: Record<string, unknown> = {};
      if (metadataStart !== -1) {
        const metadataEnd = remaining.indexOf("}'", metadataStart + 4);
        if (metadataEnd !== -1) {
          const metadataStr = remaining.slice(
            metadataStart + 4,
            metadataEnd + 1,
          );
          try {
            metadata = JSON.parse(metadataStr);
          } catch {
            // Ignore parse errors
          }
        }
      }

      chunks.push({
        source,
        source_id,
        title,
        chunk,
        metadata,
      });
    } catch (e) {
      // Skip malformed entries
      console.warn("  Warning: Skipped malformed INSERT block");
    }
  }

  return chunks;
}

/**
 * Main ingestion function
 */
async function main() {
  console.log("Starting Leadership Coach data ingestion...\n");

  // Verify environment variables
  if (!SUPABASE_URL) {
    throw new Error("SUPABASE_URL not set");
  }
  if (!SUPABASE_KEY) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY not set");
  }
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY not set");
  }

  // Check if source SQL exists
  if (!fs.existsSync(SOURCE_SQL)) {
    throw new Error("Source SQL not found: " + SOURCE_SQL);
  }

  console.log("Reading source SQL from: " + SOURCE_SQL);
  const sqlContent = fs.readFileSync(SOURCE_SQL, "utf-8");

  console.log("Parsing INSERT statements...");
  const chunks = parseInsertStatements(sqlContent);
  console.log("   Found " + chunks.length + " document chunks\n");

  if (chunks.length === 0) {
    throw new Error("Could not parse any document chunks from SQL");
  }

  console.log("Ingesting documents with fresh embeddings...\n");

  let successCount = 0;
  let errorCount = 0;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const progress = "[" + (i + 1) + "/" + chunks.length + "]";

    console.log(
      progress +
        " Processing: " +
        chunk.title.slice(0, 40) +
        "... (" +
        chunk.chunk.length +
        " chars)",
    );

    try {
      // Generate fresh embedding with text-embedding-3-small
      const embedding = await generateEmbedding(chunk.chunk);

      // Generate checksum for deduplication
      const checksum = createHash("sha256").update(chunk.chunk).digest("hex");

      // Insert document
      const { error } = await insertDocument({
        source: chunk.source,
        source_id: chunk.source_id,
        title: chunk.title,
        chunk: chunk.chunk,
        embedding,
        metadata: chunk.metadata,
        checksum,
      });

      if (error) {
        console.error("   Insert error: " + error.message);
        errorCount++;
      } else {
        successCount++;
      }
    } catch (err) {
      console.error("   Error: " + err);
      errorCount++;
    }

    // Rate limiting - avoid OpenAI rate limits
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  console.log("\n" + "=".repeat(50));
  console.log("Ingested: " + successCount + " documents");
  if (errorCount > 0) {
    console.log("Errors: " + errorCount + " documents");
  }
  console.log("Leadership Coach ingestion complete!");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
