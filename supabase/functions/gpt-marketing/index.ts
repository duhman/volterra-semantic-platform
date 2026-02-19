/**
 * GPT Marketing Assistant Edge Function
 *
 * Semantic search over brand guidelines, articles, and marketing materials
 * with market parameter for translation context.
 *
 * POST /functions/v1/gpt-marketing
 * Headers: X-API-Key: <api_key>
 * Body: {
 *   query: string,
 *   market?: 'NO' | 'SE' | 'DK' | 'DE' | 'EN',
 *   content_type?: string,
 *   count?: number
 * }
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
  market?: "NO" | "SE" | "DK" | "DE" | "EN";
  content_type?: string;
  count?: number;
}

interface SearchResult {
  id: string;
  file_name: string;
  content_type: string;
  title: string;
  content: string;
  language: string;
  theme_tags: string[];
  similarity: number;
}

// Market to language name mapping
const MARKET_LANGUAGES: Record<string, string> = {
  NO: "Norwegian (Bokmål)",
  SE: "Swedish",
  DK: "Danish",
  DE: "German",
  EN: "English",
};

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
    const auth = await verifyGptAuth(req, "marketing");
    if (!auth) {
      return errorResponse("Unauthorized", 401);
    }

    // Parse request body
    const body: SearchRequest = await req.json();

    if (!body.query || typeof body.query !== "string") {
      return errorResponse("Missing or invalid query parameter");
    }

    const count = Math.min(body.count || 5, 20);
    const market = body.market || "EN";
    const contentType = body.content_type || null;

    // Generate embedding for the query
    const embedding = await generateEmbedding(body.query);

    // Search documents using the public wrapper function
    const supabase = createServiceClient();

    const { data, error } = await supabase.rpc("match_marketing_documents", {
      query_embedding: embedding,
      match_count: count,
      filter_content_type: contentType,
      filter_language: null, // Search all languages, let GPT translate
    });

    if (error) {
      console.error("Search error:", error);
      return errorResponse("Search failed: " + error.message, 500);
    }

    const results: SearchResult[] = data || [];

    // Get target language name
    const targetLanguage = MARKET_LANGUAGES[market] || "English";

    // Format response for GPT consumption
    return jsonResponse({
      query: body.query,
      market: market,
      target_language: targetLanguage,
      translation_note: `All responses should be provided in ${targetLanguage}. If source content is in a different language, translate it.`,
      filters: {
        content_type: contentType || "all",
      },
      count: results.length,
      results: results.map((r) => ({
        id: r.id,
        title: r.title,
        content: r.content,
        content_type: r.content_type,
        source_file: r.file_name,
        source_language: r.language,
        relevance: Math.round(r.similarity * 100) / 100,
      })),
    });
  } catch (error) {
    console.error("Unexpected error:", error);
    return errorResponse("Internal server error", 500);
  }
});
