/**
 * GPT Slack Insights Edge Function
 *
 * Semantic search across Slack threads from #help-me-platform channel.
 * Replaces the old OpenAI Vector Store implementation.
 *
 * POST /functions/v1/gpt-slack-insights
 * Headers: X-API-Key: <api_key>
 * Body: { query: string, limit?: number, channel_id?: string }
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
  channel_id?: string;
}

interface ThreadResult {
  id: string;
  thread_ts: string;
  channel_id: string;
  channel_name: string;
  content: string;
  participants: string[];
  root_author: string;
  message_count: number;
  date_start: string;
  date_end: string;
  slack_link: string;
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
    const auth = await verifyGptAuth(req, "slack-insights");
    if (!auth) {
      return errorResponse("Unauthorized", 401);
    }

    // Parse request body
    const body: SearchRequest = await req.json();

    if (!body.query || typeof body.query !== "string") {
      return errorResponse("Missing or invalid query parameter");
    }

    const limit = Math.min(body.limit || 5, 20);
    const filter: Record<string, string> = {};
    if (body.channel_id) {
      filter.channel_id = body.channel_id;
    }

    // Generate embedding for the query
    const embedding = await generateEmbedding(body.query);

    // Search threads using the public wrapper function
    const supabase = createServiceClient();

    const { data, error } = await supabase.rpc("match_slack_threads", {
      query_embedding: embedding,
      match_count: limit,
      filter: Object.keys(filter).length > 0 ? filter : {},
    });

    if (error) {
      console.error("Search error:", error);
      return errorResponse("Search failed: " + error.message, 500);
    }

    const results: ThreadResult[] = data || [];

    // Format response for GPT consumption
    return jsonResponse({
      query: body.query,
      channel_filter: body.channel_id || "all",
      count: results.length,
      results: results.map((r) => ({
        thread_ts: r.thread_ts,
        channel: r.channel_name,
        content: r.content,
        participants: r.participants,
        author: r.root_author,
        messages: r.message_count,
        date_start: r.date_start,
        date_end: r.date_end,
        slack_link: r.slack_link,
        relevance: Math.round(r.similarity * 100) / 100,
      })),
    });
  } catch (error) {
    console.error("Unexpected error:", error);
    return errorResponse("Internal server error", 500);
  }
});
