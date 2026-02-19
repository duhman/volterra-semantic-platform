/**
 * Cron Job: Internal Pattern Extraction
 *
 * Extracts messaging patterns from top-performing ad assets (CTR index > 1.5)
 * and stores them with pgvector embeddings for semantic pattern matching.
 *
 * This creates a feedback loop where proven headlines/descriptions from
 * your own ads become templates for new creative.
 *
 * Environment:
 * - OPENAI_API_KEY: For generating embeddings
 * - SUPABASE_URL: Auto-injected
 * - SUPABASE_SERVICE_ROLE_KEY: Auto-injected
 * - CRON_SHARED_SECRET: Shared token for pg_cron (sent as X-Cron-Token)
 *
 * Scheduling: Daily via pg_cron (5 AM UTC, after Google Ads sync at 4 AM)
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Customer IDs mapped to markets
const CUSTOMER_MARKETS: Record<string, string> = {
  YOUR_GOOGLE_ADS_CUSTOMER_ID: "NO", // Norway
  YOUR_GOOGLE_ADS_CUSTOMER_ID: "SE", // Sweden
};

// Pattern type classification based on asset text content
type PatternType =
  | "cta"
  | "benefit"
  | "urgency"
  | "social_proof"
  | "price"
  | "feature";

// Simple heuristic to classify pattern type from text
function classifyPatternType(text: string): PatternType {
  const lower = text.toLowerCase();

  // CTA patterns - action-oriented phrases
  if (
    /\b(get|start|book|request|contact|call|sign up|register|buy|order|try|download|learn more|find out|discover)\b/.test(
      lower,
    )
  ) {
    return "cta";
  }

  // Price patterns
  if (
    /\b(kr|nok|sek|free|gratis|from|pris|rabatt|discount|save|%)\b/.test(lower)
  ) {
    return "price";
  }

  // Urgency patterns
  if (
    /\b(now|today|limited|hurry|last|offer|snart|nå|idag|siste|begrenset)\b/.test(
      lower,
    )
  ) {
    return "urgency";
  }

  // Social proof patterns
  if (
    /\b(trusted|review|customer|client|rating|award|certified|proven|\d+\s*(customers|clients|users|chargers))\b/i.test(
      text,
    )
  ) {
    return "social_proof";
  }

  // Feature patterns - technical specifications
  if (/\b(kw|fast|smart|app|control|load|balancing|dynamic)\b/i.test(text)) {
    return "feature";
  }

  // Default to benefit for value-focused messaging
  return "benefit";
}

// Generate OpenAI embedding for a text
async function generateEmbedding(
  apiKey: string,
  text: string,
): Promise<number[] | null> {
  try {
    const response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "text-embedding-3-small",
        input: text,
        dimensions: 1536,
      }),
    });

    if (!response.ok) {
      console.error(`OpenAI embedding error: ${response.status}`);
      return null;
    }

    const data = await response.json();
    return data.data?.[0]?.embedding || null;
  } catch (err) {
    console.error(`Embedding generation failed:`, err);
    return null;
  }
}

interface TopPerformerAsset {
  asset_id: string;
  asset_text: string;
  field_type: string;
  ctr_index: number;
  customer_id: string;
  impressions: number;
}

Deno.serve(async (req) => {
  // Verify internal call via cron token
  const cronTokenHeader = req.headers.get("X-Cron-Token") || "";
  const cronSecret = Deno.env.get("CRON_SHARED_SECRET") || "";
  const authHeader = req.headers.get("Authorization") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

  const hasCronAuth = cronSecret && cronTokenHeader === cronSecret;
  const hasServiceAuth = serviceKey && authHeader.includes(serviceKey);

  if (!hasCronAuth && !hasServiceAuth) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Check required env vars
  const openaiKey = Deno.env.get("OPENAI_API_KEY");

  if (!openaiKey) {
    return new Response(
      JSON.stringify({ error: "OPENAI_API_KEY not configured" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  try {
    // Parse request body for options
    let ctrIndexThreshold = 1.5; // Default: top performers are 50% above average
    let minImpressions = 100;
    let daysBack = 30;
    let customerIds: string[] = Object.keys(CUSTOMER_MARKETS);

    try {
      const body = await req.json();
      ctrIndexThreshold = body.ctrIndexThreshold || ctrIndexThreshold;
      minImpressions = body.minImpressions || minImpressions;
      daysBack = body.daysBack || daysBack;
      if (body.customerIds && Array.isArray(body.customerIds)) {
        customerIds = body.customerIds;
      }
    } catch {
      // No body, use defaults
    }

    console.log(
      `Internal pattern extraction starting - threshold: ${ctrIndexThreshold}, customers: ${customerIds.join(", ")}`,
    );

    // Set up Supabase client
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Counters
    let totalAssetsFound = 0;
    let patternsExtracted = 0;
    let patternsStored = 0;
    let patternsDuplicate = 0;

    // Process each customer account
    for (const customerId of customerIds) {
      const market = CUSTOMER_MARKETS[customerId] || null;
      console.log(
        `  Processing customer ${customerId} (${market || "unknown market"})`,
      );

      // Get top-performing assets using the existing RPC function
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - daysBack);
      const startDateStr = startDate.toISOString().split("T")[0];
      const endDateStr = new Date().toISOString().split("T")[0];

      const { data: topPerformers, error } = await supabase.rpc(
        "google_ads_get_asset_performance",
        {
          p_customer_id: customerId,
          p_start_date: startDateStr,
          p_end_date: endDateStr,
          p_field_type: null, // Both headlines and descriptions
          p_min_impressions: minImpressions,
          p_analysis_type: "top_performers",
          p_limit: 100, // Get top 100 assets per account
        },
      );

      if (error) {
        console.error(
          `  Failed to fetch top performers for ${customerId}:`,
          error,
        );
        continue;
      }

      // Filter to assets above our CTR index threshold
      const qualifyingAssets: TopPerformerAsset[] = (topPerformers || [])
        .filter(
          (a: Record<string, unknown>) =>
            (a.ctr_index as number) >= ctrIndexThreshold,
        )
        .map((a: Record<string, unknown>) => ({
          asset_id: a.asset_id as string,
          asset_text: a.asset_text as string,
          field_type: a.field_type as string,
          ctr_index: a.ctr_index as number,
          customer_id: customerId,
          impressions: a.impressions as number,
        }));

      totalAssetsFound += qualifyingAssets.length;
      console.log(
        `  Found ${qualifyingAssets.length} assets with CTR index >= ${ctrIndexThreshold}`,
      );

      // Extract patterns from qualifying assets
      for (const asset of qualifyingAssets) {
        const text = asset.asset_text.trim();

        // Skip very short or very long texts
        if (text.length < 5 || text.length > 200) continue;

        patternsExtracted++;

        // Classify the pattern type
        const patternType = classifyPatternType(text);

        try {
          // Generate embedding for the pattern
          const embedding = await generateEmbedding(openaiKey, text);

          // Format embedding for Supabase (pgvector expects array format)
          const embeddingParam = embedding ? `[${embedding.join(",")}]` : null;

          // Upsert the pattern
          const { data: insertResult, error: insertError } = await supabase.rpc(
            "google_ads_upsert_pattern",
            {
              p_pattern_type: patternType,
              p_pattern_text: text,
              p_source_type: "internal_top_performer",
              p_source_url: null, // Internal patterns don't have URLs
              p_source_asset_id: asset.asset_id,
              p_customer_id: customerId,
              p_market: market,
              p_avg_ctr_index: asset.ctr_index,
              p_confidence_score: Math.min(
                0.95,
                0.7 + (asset.ctr_index - 1) * 0.2,
              ), // Higher CTR index = higher confidence
              p_embedding: embeddingParam,
            },
          );

          if (insertError) {
            console.error(
              `    Pattern upsert failed for "${text.substring(0, 30)}...":`,
              insertError,
            );
          } else {
            patternsStored++;
          }
        } catch (err) {
          console.error(`    Error processing asset ${asset.asset_id}:`, err);
        }

        // Small delay to avoid rate limiting
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    const result = {
      status: "success",
      config: {
        ctrIndexThreshold,
        minImpressions,
        daysBack,
        customerIds,
      },
      results: {
        totalAssetsFound,
        patternsExtracted,
        patternsStored,
        patternsDuplicate: patternsExtracted - patternsStored,
      },
      timestamp: new Date().toISOString(),
    };

    console.log("Internal pattern extraction complete:", result);

    return new Response(JSON.stringify(result), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Internal pattern extraction error:", error);
    return new Response(
      JSON.stringify({ error: "Extraction failed", details: String(error) }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});
