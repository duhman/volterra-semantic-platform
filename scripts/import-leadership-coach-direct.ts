/**
 * Direct import of Leadership Coach documents with existing embeddings
 *
 * Imports documents from the source SQL file without regenerating embeddings.
 * Uses text-embedding-3-large (3072 dimensions) as-is from source.
 *
 * Usage: npx tsx scripts/import-leadership-coach-direct.ts
 */

import "dotenv/config";
import * as fs from "fs";
import * as path from "path";

// Source data
const SOURCE_SQL = path.join(
  process.cwd(),
  "./data/leadership-coach/ingest_data.sql",
);

// Target Supabase
const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

interface DocumentRow {
  source: string;
  source_id: string;
  title: string;
  chunk: string;
  embedding: string; // Already formatted as '[0.1,0.2,...]'
  metadata: string;
  checksum: string;
}

/**
 * Parse INSERT VALUES from SQL file
 * Format: ('source', 'source_id', 'title', 'chunk', '[embedding]', '{metadata}', 'checksum')
 */
function parseInsertValues(sqlContent: string): DocumentRow[] {
  const rows: DocumentRow[] = [];

  // Match the INSERT INTO statement and extract VALUES
  const insertMatch = sqlContent.match(
    /INSERT INTO gpt_leadership_coach\.gpt_documents[^V]+VALUES\s*\(/is,
  );
  if (!insertMatch) {
    console.error("Could not find INSERT statement in SQL file");
    return rows;
  }

  // Get content after VALUES (
  const valuesStart = insertMatch.index! + insertMatch[0].length;
  let content = sqlContent.slice(valuesStart);

  // Parse each row - they are separated by ), (
  // But we need to be careful with quotes inside values
  let currentRow = "";
  let inQuote = false;
  let depth = 1; // We're already inside first (

  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    const nextChar = content[i + 1];

    if (char === "'" && nextChar === "'") {
      // Escaped quote
      currentRow += "''";
      i++;
    } else if (char === "'") {
      inQuote = !inQuote;
      currentRow += char;
    } else if (!inQuote && char === "(") {
      depth++;
      currentRow += char;
    } else if (!inQuote && char === ")") {
      depth--;
      if (depth === 0) {
        // End of row
        if (currentRow.trim()) {
          const parsed = parseRow(currentRow);
          if (parsed) rows.push(parsed);
        }
        // Check if there's another row
        const remaining = content.slice(i + 1).trim();
        if (remaining.startsWith(",")) {
          // More rows
          content = remaining.slice(1).trim();
          if (content.startsWith("(")) {
            content = content.slice(1);
            i = -1; // Reset loop
            currentRow = "";
            depth = 1;
            continue;
          }
        }
        break;
      }
      currentRow += char;
    } else {
      currentRow += char;
    }
  }

  return rows;
}

/**
 * Parse a single row of values
 */
function parseRow(row: string): DocumentRow | null {
  try {
    // Split by unquoted commas
    const values: string[] = [];
    let current = "";
    let inQuote = false;

    for (let i = 0; i < row.length; i++) {
      const char = row[i];
      const nextChar = row[i + 1];

      if (char === "'" && nextChar === "'") {
        current += "'"; // Unescape
        i++;
      } else if (char === "'") {
        inQuote = !inQuote;
      } else if (!inQuote && char === ",") {
        values.push(current.trim());
        current = "";
      } else {
        current += char;
      }
    }
    values.push(current.trim());

    if (values.length < 7) {
      console.warn("  Row has fewer than 7 values:", values.length);
      return null;
    }

    return {
      source: values[0],
      source_id: values[1],
      title: values[2],
      chunk: values[3],
      embedding: values[4], // Already '[0.1,0.2,...]' format
      metadata: values[5],
      checksum: values[6],
    };
  } catch (e) {
    console.warn("  Failed to parse row:", e);
    return null;
  }
}

/**
 * Insert document via direct SQL using curl (bypasses PostgREST cache issues)
 */
async function insertDocument(doc: DocumentRow): Promise<boolean> {
  // Clean the embedding string (remove leading/trailing quotes if present)
  let embedding = doc.embedding;
  if (embedding.startsWith("'")) embedding = embedding.slice(1);
  if (embedding.endsWith("'")) embedding = embedding.slice(0, -1);

  // Parse metadata
  let metadata = doc.metadata;
  if (metadata.startsWith("'")) metadata = metadata.slice(1);
  if (metadata.endsWith("'")) metadata = metadata.slice(0, -1);
  let metadataObj = {};
  try {
    metadataObj = JSON.parse(metadata);
  } catch {
    // Keep as empty object
  }

  // Escape single quotes in text fields for SQL
  const escapeSQL = (s: string) => s.replace(/'/g, "''");

  // Build INSERT SQL directly
  const sql = `
    INSERT INTO gpt_leadership_coach.documents
      (source, source_id, title, chunk, embedding, metadata, checksum)
    VALUES
      ('${escapeSQL(doc.source)}',
       '${escapeSQL(doc.source_id)}',
       '${escapeSQL(doc.title)}',
       '${escapeSQL(doc.chunk)}',
       '${embedding}'::vector(3072),
       '${JSON.stringify(metadataObj).replace(/'/g, "''")}',
       '${escapeSQL(doc.checksum)}')
    RETURNING id;
  `;

  // Use pg_query RPC or direct API - but let's try PostgREST insert to table first
  // Since gpt_leadership_coach schema is not exposed, we need a different approach

  // Try using the public insert helper via execFileSync curl
  const { execFileSync } = await import("child_process");

  try {
    const body = JSON.stringify({
      p_source: doc.source,
      p_source_id: doc.source_id,
      p_title: doc.title,
      p_chunk: doc.chunk,
      p_embedding: embedding,
      p_metadata: metadataObj,
      p_checksum: doc.checksum,
    });

    const result = execFileSync(
      "curl",
      [
        "-s",
        "-X",
        "POST",
        `${SUPABASE_URL}/rest/v1/rpc/insert_leadership_coach_document`,
        "-H",
        `apikey: ${SUPABASE_KEY}`,
        "-H",
        `Authorization: Bearer ${SUPABASE_KEY}`,
        "-H",
        "Content-Type: application/json",
        "-d",
        body,
      ],
      { encoding: "utf-8" },
    );

    // Check if it's an error
    if (result.includes('"code"') && result.includes('"message"')) {
      const parsed = JSON.parse(result);
      if (parsed.code) {
        console.error("  Insert failed:", parsed.message);
        return false;
      }
    }

    return true;
  } catch (err) {
    console.error("  Insert error:", err);
    return false;
  }
}

async function main() {
  console.log("Direct Leadership Coach data import\n");
  console.log("Using existing embeddings (3072-dim text-embedding-3-large)\n");

  // Verify config
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  // Check source file
  if (!fs.existsSync(SOURCE_SQL)) {
    throw new Error("Source SQL not found: " + SOURCE_SQL);
  }

  console.log("Reading source SQL: " + SOURCE_SQL);
  const sqlContent = fs.readFileSync(SOURCE_SQL, "utf-8");
  console.log("File size: " + (sqlContent.length / 1024).toFixed(1) + " KB\n");

  console.log("Parsing INSERT statements...");
  const rows = parseInsertValues(sqlContent);
  console.log("Found " + rows.length + " document chunks\n");

  if (rows.length === 0) {
    throw new Error("Could not parse any rows from SQL file");
  }

  console.log("Importing documents...\n");

  let success = 0;
  let failed = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const progress = `[${i + 1}/${rows.length}]`;

    console.log(
      `${progress} ${row.title.slice(0, 40)}... (${row.chunk.length} chars)`,
    );

    if (await insertDocument(row)) {
      success++;
    } else {
      failed++;
    }
  }

  console.log("\n" + "=".repeat(50));
  console.log("Import complete!");
  console.log(`  Success: ${success}`);
  if (failed > 0) {
    console.log(`  Failed: ${failed}`);
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
