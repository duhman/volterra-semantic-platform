/**
 * Ingest Employee Handbook into Leadership Coach database
 *
 * Reads markdown files from the handbook directory, chunks them,
 * generates embeddings, and inserts into gpt_leadership_coach.documents.
 *
 * Usage: npx tsx scripts/ingest-employee-handbook.ts
 */

import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

const HANDBOOK_DIR = "./data/employee-handbook";
const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

interface DocumentChunk {
  source: string;
  source_id: string;
  title: string;
  chunk: string;
  metadata: Record<string, unknown>;
  checksum: string;
}

/**
 * Generate embedding using Edge Function (which has valid OPENAI_API_KEY)
 */
async function generateEmbedding(text: string): Promise<number[]> {
  const response = await fetch(
    `${SUPABASE_URL}/functions/v1/generate-embedding`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text,
        model: "text-embedding-3-large",
      }),
    },
  );

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Embedding API error: ${error}`);
  }

  const data = await response.json();
  return data.embedding;
}

/**
 * Parse markdown file into chunks based on headings
 */
function parseMarkdownToChunks(
  content: string,
  filename: string,
): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  const lines = content.split("\n");

  let currentTitle = filename
    .replace(".md", "")
    .replace(/([A-Z])/g, " $1")
    .trim();
  let currentChunk = "";
  let currentHeader = "";
  let parentHeader = "";
  let level = 0;

  for (const line of lines) {
    // Check for heading
    const headingMatch = line.match(/^(#{1,6})\s+(.+)/);

    if (headingMatch) {
      // Save previous chunk if it has content
      if (currentChunk.trim().length > 50) {
        chunks.push({
          source: "handbook",
          source_id: filename,
          title: currentTitle,
          chunk: currentChunk.trim(),
          metadata: {
            header: currentHeader,
            parentHeader: parentHeader,
            level: level,
            fileType: "md",
          },
          checksum: crypto
            .createHash("sha256")
            .update(currentChunk.trim())
            .digest("hex"),
        });
      }

      // Update headers
      const newLevel = headingMatch[1].length;
      const newHeader = headingMatch[2].trim();

      if (newLevel <= 2) {
        parentHeader = "";
        currentTitle = newHeader;
      } else if (newLevel > level) {
        parentHeader = currentHeader;
      }

      currentHeader = newHeader;
      level = newLevel;
      currentChunk = line + "\n";
    } else {
      currentChunk += line + "\n";
    }
  }

  // Don't forget the last chunk
  if (currentChunk.trim().length > 50) {
    chunks.push({
      source: "handbook",
      source_id: filename,
      title: currentTitle,
      chunk: currentChunk.trim(),
      metadata: {
        header: currentHeader,
        parentHeader: parentHeader,
        level: level,
        fileType: "md",
      },
      checksum: crypto
        .createHash("sha256")
        .update(currentChunk.trim())
        .digest("hex"),
    });
  }

  return chunks;
}

/**
 * Insert document via RPC function
 */
async function insertDocument(
  chunk: DocumentChunk,
  embedding: number[],
): Promise<boolean> {
  const body = JSON.stringify({
    p_source: chunk.source,
    p_source_id: chunk.source_id,
    p_title: chunk.title,
    p_chunk: chunk.chunk,
    p_embedding: `[${embedding.join(",")}]`,
    p_metadata: chunk.metadata,
    p_checksum: chunk.checksum,
  });

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/rpc/insert_leadership_coach_document`,
    {
      method: "POST",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
      },
      body,
    },
  );

  if (!response.ok) {
    const error = await response.text();
    console.error(`  Insert failed: ${error}`);
    return false;
  }

  return true;
}

async function main() {
  console.log("Employee Handbook Ingestion\n");
  console.log("Using text-embedding-3-large (3072 dimensions)\n");

  // Verify config
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  // Get all markdown files
  const files = fs
    .readdirSync(HANDBOOK_DIR)
    .filter((f) => f.endsWith(".md") && !f.startsWith("GEMINI"));

  console.log(`Found ${files.length} markdown files\n`);

  // Parse all files into chunks
  const allChunks: DocumentChunk[] = [];

  for (const file of files) {
    const filepath = path.join(HANDBOOK_DIR, file);
    const content = fs.readFileSync(filepath, "utf-8");
    const chunks = parseMarkdownToChunks(content, file);
    console.log(`  ${file}: ${chunks.length} chunks`);
    allChunks.push(...chunks);
  }

  console.log(`\nTotal chunks to process: ${allChunks.length}\n`);

  // Process each chunk
  let success = 0;
  let failed = 0;

  for (let i = 0; i < allChunks.length; i++) {
    const chunk = allChunks[i];
    const progress = `[${i + 1}/${allChunks.length}]`;

    console.log(
      `${progress} ${chunk.title.slice(0, 40)}... (${chunk.chunk.length} chars)`,
    );

    try {
      // Generate embedding
      const embedding = await generateEmbedding(chunk.chunk);

      // Insert document
      if (await insertDocument(chunk, embedding)) {
        success++;
      } else {
        failed++;
      }

      // Rate limit: ~3 requests per second
      await new Promise((resolve) => setTimeout(resolve, 350));
    } catch (err) {
      console.error(`  Error: ${err}`);
      failed++;
    }
  }

  console.log("\n" + "=".repeat(50));
  console.log("Ingestion complete!");
  console.log(`  Success: ${success}`);
  if (failed > 0) {
    console.log(`  Failed: ${failed}`);
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
