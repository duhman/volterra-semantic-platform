/**
 * GPT Leadership Coach Edge Function
 *
 * Semantic search across organizational knowledge documents.
 * Powers the Executive Coach GPT action.
 *
 * POST /functions/v1/gpt-leadership-coach
 * Headers: X-API-Key: <api_key>
 * Body: { query: string, limit?: number, filter?: { source?: string } }
 */

import {
  handleCors,
  jsonResponse,
  errorResponse,
  verifyGptAuth,
  createServiceClient,
  generateEmbedding,
} from "../_shared/index.ts";

interface SearchRequest {
  query: string;
  limit?: number;
  filter?: {
    source?: string; // 'playbook' or 'handbook'
  };
}

interface SearchResult {
  id: string;
  source: string;
  source_id: string;
  title: string;
  chunk: string;
  metadata: Record<string, unknown>;
  similarity: number;
}

Deno.serve(async (req) => {
  // Handle CORS preflight
  const corsResponse = handleCors(req);
  if (corsResponse) return corsResponse;

  // Only accept POST
  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  try {
    // Verify API key
    const auth = await verifyGptAuth(req, "leadership-coach");
    if (!auth) {
      return errorResponse("Unauthorized", 401);
    }

    // Parse request body
    const body: SearchRequest = await req.json();

    if (!body.query || typeof body.query !== "string") {
      return errorResponse("Missing or invalid query parameter");
    }

    const limit = Math.min(body.limit || 5, 20);
    const filter = body.filter || {};

    // Generate embedding for the query (3072 dims to match stored documents)
    const embedding = await generateEmbedding(
      body.query,
      "text-embedding-3-large",
    );

    // Search documents using the public wrapper function
    const supabase = createServiceClient();

    const { data, error } = await supabase.rpc(
      "match_leadership_coach_documents",
      {
        query_embedding: embedding,
        match_count: limit,
        filter: filter,
      },
    );

    if (error) {
      console.error("Search error:", error);
      return errorResponse("Search failed: " + error.message, 500);
    }

    const results: SearchResult[] = data || [];

    // Format response for GPT consumption (matches original schema)
    return jsonResponse({
      results: results.map((r) => ({
        content: r.chunk,
        source: r.title || r.source_id,
        relevance: (r.similarity || 0).toFixed(4),
        metadata: r.metadata,
      })),
      count: results.length,
    });
  } catch (error) {
    console.error("Unexpected error:", error);
    return errorResponse("Internal server error", 500);
  }
});
