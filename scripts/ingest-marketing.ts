/**
 * Ingest Marketing PDFs into gpt_marketing schema
 *
 * Usage: npm run ingest:marketing
 *
 * Processes 8 PDF files from docs/marketing-materials/:
 * - ChatGPT General Info.pdf (brand_guidelines)
 * - ChatGPT Tone of Voice Guide.pdf (brand_guidelines)
 * - ChatGPT Colors.pdf (brand_guidelines)
 * - ChatGPT Dictionary.pdf (dictionary)
 * - ChatGPT Personas Norsk.pdf (personas)
 * - ChatGPT Articles.pdf (articles)
 * - ChatGPT Email Samples.pdf (email)
 * - ChatGPT LinkedIn Samples.pdf (linkedin)
 */

import dotenv from "dotenv";
dotenv.config({ override: true });
import OpenAI from "openai";
import * as fs from "fs";
import * as path from "path";

// Dynamic import for pdf-parse (CommonJS module)
const pdfParse = await import("pdf-parse").then((m) => m.default);

// Configuration
const MARKETING_PATH = path.join(process.cwd(), "docs/marketing-materials");

// Supabase configuration
const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
});

// Content type mapping based on filename
const CONTENT_TYPE_MAP: Record<string, { type: string; language: string }> = {
  "ChatGPT General Info.pdf": { type: "brand_guidelines", language: "en" },
  "ChatGPT Tone of Voice Guide.pdf": {
    type: "brand_guidelines",
    language: "en",
  },
  "ChatGPT Colors.pdf": { type: "brand_guidelines", language: "en" },
  "ChatGPT Dictionary.pdf": { type: "dictionary", language: "en" },
  "ChatGPT Personas Norsk.pdf": { type: "personas", language: "no" },
  "ChatGPT Articles.pdf": { type: "articles", language: "no" },
  "ChatGPT Email Samples.pdf": { type: "email", language: "no" },
  "ChatGPT LinkedIn Samples.pdf": { type: "linkedin", language: "en" },
};

/**
 * Insert document via Edge Function (bypasses PostgREST cache entirely)
 * The Edge Function uses direct PostgreSQL connection
 */
async function insertDocument(doc: {
  file_name: string;
  content_type: string;
  title: string;
  content: string;
  embedding: number[];
  language: string;
  chunk_index: number;
}): Promise<{ error: Error | null }> {
  try {
    const url = `${SUPABASE_URL}/functions/v1/ingest-marketing-doc`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${SUPABASE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(doc),
    });

    if (!response.ok) {
      const errorText = await response.text();
      try {
        const errorData = JSON.parse(errorText);
        return {
          error: new Error(errorData.error || `HTTP ${response.status}`),
        };
      } catch {
        return {
          error: new Error(`HTTP ${response.status}: ${response.statusText}`),
        };
      }
    }

    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err : new Error(String(err)) };
  }
}

/**
 * Generate embedding for text
 */
async function generateEmbedding(text: string): Promise<number[]> {
  // Truncate to ~6000 tokens for embedding (text-embedding-3-small max is 8192)
  const truncatedText = text.slice(0, 24000);

  const response = await openai.embeddings.create({
    model: "text-embedding-3-small",
    input: truncatedText,
  });
  return response.data[0].embedding;
}

/**
 * Split text into chunks by paragraphs/sections
 * Aims for ~500 word chunks with some overlap
 */
function chunkText(text: string, targetWords = 500): string[] {
  const paragraphs = text.split(/\n\n+/);
  const chunks: string[] = [];
  let currentChunk = "";
  let currentWordCount = 0;

  for (const paragraph of paragraphs) {
    const paragraphWords = paragraph.split(/\s+/).length;

    // If adding this paragraph exceeds target and we have content, save chunk
    if (
      currentWordCount + paragraphWords > targetWords &&
      currentChunk.trim()
    ) {
      chunks.push(currentChunk.trim());
      // Keep some overlap (last paragraph)
      const lastParagraph = currentChunk.split(/\n\n+/).pop() || "";
      currentChunk = lastParagraph + "\n\n" + paragraph;
      currentWordCount = lastParagraph.split(/\s+/).length + paragraphWords;
    } else {
      currentChunk += (currentChunk ? "\n\n" : "") + paragraph;
      currentWordCount += paragraphWords;
    }
  }

  // Don't forget the last chunk
  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }

  return chunks;
}

/**
 * Extract title from chunk (first line that looks like a heading)
 */
function extractTitle(chunk: string, fallbackIndex: number): string {
  const lines = chunk.split("\n");
  for (const line of lines.slice(0, 5)) {
    const trimmed = line.trim();
    // Look for heading-like patterns
    if (trimmed && trimmed.length < 100 && !trimmed.endsWith(".")) {
      return trimmed;
    }
  }
  return `Section ${fallbackIndex + 1}`;
}

/**
 * Special chunking for dictionary - one term per chunk
 */
function chunkDictionary(
  text: string,
): Array<{ title: string; content: string }> {
  const chunks: Array<{ title: string; content: string }> = [];

  // Dictionary entries typically have term followed by definition
  // Pattern: term on one line, definition follows
  const lines = text.split("\n");
  let currentTerm = "";
  let currentDefinition = "";

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Detect term lines (short, no period at end, possibly bold/caps)
    const isTermLine =
      trimmed.length < 50 &&
      !trimmed.endsWith(".") &&
      !trimmed.startsWith("-") &&
      !trimmed.match(/^\d+\./);

    if (isTermLine && currentDefinition) {
      // Save previous entry
      chunks.push({
        title: currentTerm || "Term",
        content: `${currentTerm}\n\n${currentDefinition}`.trim(),
      });
      currentTerm = trimmed;
      currentDefinition = "";
    } else if (isTermLine && !currentDefinition) {
      currentTerm = trimmed;
    } else {
      currentDefinition += (currentDefinition ? "\n" : "") + trimmed;
    }
  }

  // Save last entry
  if (currentTerm || currentDefinition) {
    chunks.push({
      title: currentTerm || "Term",
      content: `${currentTerm}\n\n${currentDefinition}`.trim(),
    });
  }

  // If chunking didn't work well, fall back to regular chunking
  if (chunks.length < 5) {
    return chunkText(text, 300).map((c, i) => ({
      title: extractTitle(c, i),
      content: c,
    }));
  }

  return chunks;
}

/**
 * Special chunking for personas - one persona per chunk
 */
function chunkPersonas(
  text: string,
): Array<{ title: string; content: string }> {
  // Split by persona markers (names in caps, "Persona:" labels, etc.)
  const personaPattern =
    /(?=(?:^|\n)(?:[A-Z][A-Za-z]+(?:\s+[A-Z][a-z]+)?)\s*(?:\n|$))/;
  const sections = text.split(personaPattern).filter((s) => s.trim());

  if (sections.length < 2) {
    // Fallback to regular chunking
    return chunkText(text, 800).map((c, i) => ({
      title: extractTitle(c, i),
      content: c,
    }));
  }

  return sections.map((section, i) => {
    const title = extractTitle(section, i);
    return {
      title: title.includes("Persona") ? title : `Persona: ${title}`,
      content: section.trim(),
    };
  });
}

/**
 * Process a single PDF file
 */
async function processPdf(fileName: string): Promise<number> {
  const filePath = path.join(MARKETING_PATH, fileName);
  const config = CONTENT_TYPE_MAP[fileName];

  if (!config) {
    console.log(`  ⚠️ Unknown file type: ${fileName}, skipping`);
    return 0;
  }

  console.log(
    `\n📄 Processing: ${fileName} (${config.type}, ${config.language})`,
  );

  // Read and parse PDF
  const dataBuffer = fs.readFileSync(filePath);
  const pdfData = await pdfParse(dataBuffer);
  const text = pdfData.text;

  console.log(`  Pages: ${pdfData.numpages}, Characters: ${text.length}`);

  // Chunk based on content type
  let chunks: Array<{ title: string; content: string }>;

  switch (config.type) {
    case "dictionary":
      chunks = chunkDictionary(text);
      break;
    case "personas":
      chunks = chunkPersonas(text);
      break;
    default:
      // Regular chunking for articles, guidelines, email, linkedin
      chunks = chunkText(text).map((c, i) => ({
        title: extractTitle(c, i),
        content: c,
      }));
  }

  console.log(`  Chunks: ${chunks.length}`);

  // Insert each chunk
  let insertedCount = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];

    // Skip very short chunks
    if (chunk.content.length < 50) {
      continue;
    }

    console.log(`  [${i + 1}/${chunks.length}] ${chunk.title.slice(0, 50)}...`);

    // Generate embedding
    const embedding = await generateEmbedding(chunk.content);

    // Insert directly via PostgREST
    const { error } = await insertDocument({
      file_name: fileName,
      content_type: config.type,
      title: chunk.title,
      content: chunk.content,
      embedding: embedding,
      language: config.language,
      chunk_index: i,
    });

    if (error) {
      console.error(`    ❌ Error: ${error.message}`);
    } else {
      insertedCount++;
    }

    // Rate limiting - avoid OpenAI rate limits
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  console.log(`  ✅ Inserted ${insertedCount} chunks`);
  return insertedCount;
}

/**
 * Main ingestion function
 */
async function main() {
  console.log("🚀 Starting Marketing Materials ingestion...\n");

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

  // Verify source directory exists
  if (!fs.existsSync(MARKETING_PATH)) {
    throw new Error(
      `Marketing materials directory not found: ${MARKETING_PATH}`,
    );
  }

  // Get list of PDF files
  const files = fs
    .readdirSync(MARKETING_PATH)
    .filter((f) => f.endsWith(".pdf"));
  console.log(`Found ${files.length} PDF files to process`);

  let totalChunks = 0;

  for (const file of files) {
    try {
      const count = await processPdf(file);
      totalChunks += count;
    } catch (error) {
      console.error(`❌ Error processing ${file}:`, error);
    }
  }

  console.log(`\n🎉 Ingestion complete! Total chunks inserted: ${totalChunks}`);
}

main().catch((error) => {
  console.error("\n❌ Ingestion failed:", error);
  process.exit(1);
});
