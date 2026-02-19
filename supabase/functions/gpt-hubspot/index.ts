/**
 * GPT HubSpot - Semantic Search for Support Tickets
 *
 * Provides semantic search over HubSpot ticket transcripts for the
 * HubSpot Vector Insights Analyst GPT.
 *
 * Authentication: X-API-Key header with key from gpt_api_keys table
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
  category?: string;
  subcategory?: string;
  priority?: string;
  language?: string;
}

interface SearchResult {
  ticket_id: string;
  subject: string;
  content: string;
  customer_name: string;
  category: string;
  subcategory: string;
  priority: string;
  message_count: number;
  hubspot_link: string;
  create_date: string;
  relevance: number;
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
    const auth = await verifyGptAuth(req, "hubspot");
    if (!auth) {
      return errorResponse("Invalid or inactive API key", 401);
    }

    // Parse request
    const body: SearchRequest = await req.json();

    if (!body.query || body.query.trim().length < 3) {
      return errorResponse("Query must be at least 3 characters", 400);
    }

    const limit = Math.min(Math.max(body.limit || 5, 1), 20);

    // Generate embedding for query
    const embedding = await generateEmbedding(body.query);

    // Build filter object
    const filter: Record<string, string> = {};
    if (body.category) filter.category = body.category;
    if (body.subcategory) filter.subcategory = body.subcategory;
    if (body.priority) filter.priority = body.priority;
    if (body.language) filter.language = body.language;

    // Search using RPC function
    const supabase = createServiceClient();
    const { data, error } = await supabase.rpc("match_hubspot_tickets", {
      query_embedding: embedding,
      match_count: limit,
      filter: Object.keys(filter).length > 0 ? filter : {},
    });

    if (error) {
      console.error("Search error:", error);
      return errorResponse("Search failed", 500);
    }

    // Format results
    const results: SearchResult[] = (data || []).map(
      (row: {
        ticket_id: string;
        subject: string;
        content: string;
        customer_name: string;
        category: string;
        subcategory: string;
        priority: string;
        message_count: number;
        hubspot_link: string;
        create_date: string;
        similarity: number;
      }) => ({
        ticket_id: row.ticket_id,
        subject: row.subject || "No subject",
        content: row.content,
        customer_name: row.customer_name || "Unknown",
        category: row.category || "uncategorized",
        subcategory: row.subcategory || "",
        priority: row.priority || "low",
        message_count: row.message_count || 0,
        hubspot_link:
          row.hubspot_link ||
          `https://app-eu1.hubspot.com/contacts/YOUR_PORTAL_ID/record/0-5/${row.ticket_id}`,
        create_date: row.create_date,
        relevance: Math.round((row.similarity || 0) * 100) / 100,
      }),
    );

    return jsonResponse({
      query: body.query,
      filters: filter,
      count: results.length,
      results,
    });
  } catch (err) {
    console.error("Request error:", err);
    return errorResponse("Internal server error", 500);
  }
});
