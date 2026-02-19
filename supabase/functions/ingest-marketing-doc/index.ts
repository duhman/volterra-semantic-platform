/**
 * Marketing Document Ingestion Helper
 *
 * Inserts documents directly to gpt_marketing.documents using direct PostgreSQL,
 * bypassing PostgREST schema cache issues completely.
 *
 * POST /functions/v1/ingest-marketing-doc
 * Headers: Authorization: Bearer <service_role_key>
 */

import { Client } from "https://deno.land/x/postgres@v0.19.3/mod.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type",
};

interface DocumentPayload {
  file_name: string;
  content_type: string;
  title: string;
  content: string;
  embedding: number[];
  language: string;
  chunk_index: number;
}

/**
 * Verify that a JWT is a service_role key for this project
 */
function verifyServiceRoleToken(token: string): boolean {
  try {
    // Decode JWT payload (base64)
    const parts = token.split(".");
    if (parts.length !== 3) return false;

    const payload = JSON.parse(atob(parts[1]));

    // Check role is service_role
    if (payload.role !== "service_role") {
      console.log("Token role is not service_role:", payload.role);
      return false;
    }

    // Check the ref matches our project
    const expectedRef = Deno.env
      .get("SUPABASE_URL")
      ?.match(/https:\/\/([^.]+)\.supabase\.co/)?.[1];
    if (payload.ref !== expectedRef) {
      console.log(`Token ref mismatch: ${payload.ref} vs ${expectedRef}`);
      return false;
    }

    return true;
  } catch (e) {
    console.error("Token verification failed:", e);
    return false;
  }
}

Deno.serve(async (req) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let client: Client | null = null;

  try {
    // Verify authorization (must be a service_role key)
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Missing authorization" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const token = authHeader.replace("Bearer ", "");
    if (!verifyServiceRoleToken(token)) {
      return new Response(JSON.stringify({ error: "Invalid authorization" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const doc: DocumentPayload = await req.json();

    // Validate required fields
    if (!doc.file_name || !doc.content_type || !doc.content || !doc.embedding) {
      return new Response(
        JSON.stringify({ error: "Missing required fields" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // Connect directly to PostgreSQL via pooler (transaction mode)
    // Environment variables are auto-injected by Supabase
    const databaseUrl = Deno.env.get("SUPABASE_DB_URL");

    if (!databaseUrl) {
      throw new Error("SUPABASE_DB_URL not configured");
    }

    client = new Client(databaseUrl);
    await client.connect();

    // Set search path for vector operations
    await client.queryArray(
      "SET search_path = 'extensions', 'gpt_marketing', 'public'",
    );

    // Insert document directly
    const embeddingStr = JSON.stringify(doc.embedding);

    const result = await client.queryObject<{ id: string }>`
      INSERT INTO gpt_marketing.documents
        (file_name, content_type, title, content, embedding, language, chunk_index)
      VALUES
        (${doc.file_name}, ${doc.content_type}, ${doc.title || ""}, ${doc.content},
         ${embeddingStr}::vector, ${doc.language || "en"}, ${doc.chunk_index || 0})
      RETURNING id
    `;

    await client.end();

    return new Response(
      JSON.stringify({ success: true, id: result.rows[0]?.id }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (error) {
    console.error("Insert error:", error);

    if (client) {
      try {
        await client.end();
      } catch {
        // Ignore cleanup errors
      }
    }

    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : "Unknown error",
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
