/**
 * Ingest intake-form Q&A and documents into volterra_dd schema
 *
 * Usage: npm run ingest:data-tool
 *
 * Migrates:
 * 1. canonical-qna.jsonl - Q&A pairs with citations
 * 2. resources/processed/*.md - Processed documents
 */

import "dotenv/config";
import OpenAI from "openai";
import * as fs from "fs";
import * as path from "path";

// Configuration
const DATA_TOOL_PATH = path.join(process.cwd(), "../data-tool");
const QNA_FILE = path.join(DATA_TOOL_PATH, "canonical-qna.jsonl");
const DOCS_PATH = path.join(DATA_TOOL_PATH, "resources/processed");

// Supabase configuration
const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

/**
 * Call RPC function via direct HTTP (bypasses JS client schema cache issues)
 */
async function callRpc(
  functionName: string,
  params: Record<string, unknown>,
  debug = false,
): Promise<{ data: unknown; error: Error | null }> {
  const body = JSON.stringify(params);

  if (debug) {
    console.log("  [DEBUG] Request body:", body.slice(0, 500) + "...");
  }

  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${functionName}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body,
  });

  if (!response.ok) {
    const errorText = await response.text();
    if (debug) {
      console.log("  [DEBUG] Error response:", errorText);
    }
    try {
      const error = JSON.parse(errorText);
      return {
        data: null,
        error: new Error(error.message || `HTTP ${response.status}`),
      };
    } catch {
      return {
        data: null,
        error: new Error(errorText || `HTTP ${response.status}`),
      };
    }
  }

  const data = await response.json();
  return { data, error: null };
}

interface QnAEntry {
  id: string;
  section: string;
  category: string;
  market: string;
  question: string;
  answer: string;
  concise_summary: string;
  keywords: string[];
  citations: Array<{
    title: string;
    filename: string;
    location: string;
  }>;
}

/**
 * Generate embedding for text
 */
async function generateEmbedding(text: string): Promise<number[]> {
  const response = await openai.embeddings.create({
    model: "text-embedding-3-small",
    input: text,
  });
  return response.data[0].embedding;
}

/**
 * Ingest Q&A pairs from canonical-qna.jsonl
 */
async function ingestQnA() {
  console.log("📄 Ingesting Q&A pairs from canonical-qna.jsonl...");

  const content = fs.readFileSync(QNA_FILE, "utf-8");
  const lines = content.split("\n").filter((line) => line.trim());

  let count = 0;
  for (const line of lines) {
    const entry: QnAEntry = JSON.parse(line);

    // Create combined text for embedding
    const embeddingText = `Question: ${entry.question}\n\nAnswer: ${entry.answer}`;

    console.log(
      `  Processing Q&A: ${entry.id} - ${entry.question.slice(0, 50)}...`,
    );

    // Generate embedding
    const embedding = await generateEmbedding(embeddingText);

    // Insert via RPC function - only send required params, let others default to NULL
    // This avoids PostgREST schema cache type matching issues with TEXT[]/JSONB
    const rpcParams: Record<string, unknown> = {
      p_title: entry.question,
      p_content: entry.answer,
      p_embedding: JSON.stringify(embedding),
    };
    // Add optional params only if they have values
    if (entry.category) rpcParams.p_category = entry.category;
    if (entry.doc_type || true) rpcParams.p_doc_type = "qna"; // always set for Q&A
    if (entry.market) rpcParams.p_market = entry.market;
    rpcParams.p_source_file = "canonical-qna.jsonl";
    if (entry.section) rpcParams.p_section = entry.section;
    if (entry.question) rpcParams.p_question = entry.question;
    // Skip arrays/objects that cause type matching issues
    // if (entry.keywords) rpcParams.p_keywords = entry.keywords;
    // if (entry.citations) rpcParams.p_citations = entry.citations;

    const isFirst = count === 0;
    const { error } = await callRpc("insert_dd_document", rpcParams, isFirst);

    if (error) {
      console.error(`  ❌ Error inserting ${entry.id}:`, error.message);
    } else {
      count++;
    }

    // Rate limiting - 1 request per 100ms
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  console.log(`✅ Ingested ${count} Q&A pairs`);
}

/**
 * Ingest processed documents from resources/processed/
 */
async function ingestDocuments() {
  console.log("📁 Ingesting documents from resources/processed/...");

  if (!fs.existsSync(DOCS_PATH)) {
    console.log("  ⚠️ No processed documents directory found");
    return;
  }

  const files = fs.readdirSync(DOCS_PATH).filter((f) => f.endsWith(".md"));

  let count = 0;
  for (const file of files) {
    const filePath = path.join(DOCS_PATH, file);
    const content = fs.readFileSync(filePath, "utf-8");

    // Extract title from first heading or filename
    const titleMatch = content.match(/^#\s+(.+)$/m);
    const title = titleMatch ? titleMatch[1] : file.replace(".md", "");

    // Determine category and market from filename
    let category = "general";
    let market = "all";

    if (file.includes("T&C") || file.includes("TC-")) {
      category = "legal";
      if (file.includes("-NO")) market = "NO";
      if (file.includes("-SE")) market = "SE";
      if (file.includes("-DE")) market = "DE";
      if (file.includes("-DK")) market = "DK";
    } else if (file.includes("IM") || file.includes("investor")) {
      category = "investor";
    } else if (file.includes("TDD") || file.includes("technical")) {
      category = "product";
    } else if (file.includes("snapshot") || file.includes("kpi")) {
      category = "financial";
    }

    console.log(`  Processing: ${file}`);

    // Generate embedding for the full document
    // Truncate to ~6000 tokens for embedding (text-embedding-3-small max is 8192)
    const truncatedContent = content.slice(0, 20000);
    const embedding = await generateEmbedding(truncatedContent);

    // Insert via RPC function (direct HTTP call to bypass schema cache issues)
    const { error } = await callRpc("insert_dd_document", {
      p_title: title,
      p_content: content,
      p_embedding: JSON.stringify(embedding),
      p_category: category,
      p_doc_type: "document",
      p_market: market,
      p_source_file: file,
    });

    if (error) {
      console.error(`  ❌ Error inserting ${file}:`, error.message);
    } else {
      count++;
    }

    // Rate limiting
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  console.log(`✅ Ingested ${count} documents`);
}

/**
 * Main ingestion function
 */
async function main() {
  console.log("Starting data-tool ingestion...\n");

  // Verify environment variables
  if (!process.env.SUPABASE_URL) {
    throw new Error("SUPABASE_URL not set");
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY not set");
  }
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY not set");
  }

  // Verify source files exist
  if (!fs.existsSync(QNA_FILE)) {
    throw new Error(`Q&A file not found: ${QNA_FILE}`);
  }

  try {
    await ingestQnA();
    await ingestDocuments();
    console.log("\n🎉 Ingestion complete!");
  } catch (error) {
    console.error("\n❌ Ingestion failed:", error);
    process.exit(1);
  }
}

main();
