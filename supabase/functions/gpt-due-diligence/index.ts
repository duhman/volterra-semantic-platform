/**
 * GPT Due Diligence Edge Function
 *
 * Semantic search across Due Diligence documents and Q&A pairs.
 * Replaces the old intake-form Express API.
 *
 * POST /functions/v1/gpt-due-diligence
 * Headers: X-API-Key: <api_key>
 * Body: { query: string, limit?: number, market?: string, category?: string }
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
  market?: string; // 'NO', 'SE', 'DE', 'DK', 'all'
  category?: string; // 'investor', 'financial', 'legal', 'product', 'market'
}

interface SearchResult {
  id: string;
  title: string;
  content: string;
  question: string | null;
  category: string | null;
  market: string | null;
  citations: unknown;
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
    const auth = await verifyGptAuth(req, "buzzy-dd");
    if (!auth) {
      return errorResponse("Unauthorized", 401);
    }

    // Parse request body
    const body: SearchRequest = await req.json();

    if (!body.query || typeof body.query !== "string") {
      return errorResponse("Missing or invalid query parameter");
    }

    const limit = Math.min(body.limit || 5, 20);
    const market = body.market || null;
    const category = body.category || null;

    // Generate embedding for the query
    const embedding = await generateEmbedding(body.query);

    // Search documents using the public wrapper function
    const supabase = createServiceClient();

    const { data, error } = await supabase.rpc("match_dd_documents", {
      query_embedding: embedding,
      match_count: limit,
      filter_market: market,
      filter_category: category,
    });

    if (error) {
      console.error("Search error:", error);
      return errorResponse("Search failed: " + error.message, 500);
    }

    const results: SearchResult[] = data || [];

    // Format response for GPT consumption
    return jsonResponse({
      query: body.query,
      filters: {
        market: market || "all",
        category: category || "all",
      },
      count: results.length,
      results: results.map((r) => ({
        id: r.id,
        title: r.title,
        content: r.content,
        question: r.question,
        category: r.category,
        market: r.market,
        citations: r.citations,
        relevance: Math.round(r.similarity * 100) / 100,
      })),
    });
  } catch (error) {
    console.error("Unexpected error:", error);
    return errorResponse("Internal server error", 500);
  }
});
