/**
 * Cron Job: Firecrawl Competitor Research
 *
 * Scrapes competitor landing pages weekly via Firecrawl API,
 * extracts messaging patterns using LLM, and stores with pgvector embeddings
 * for semantic pattern matching.
 *
 * Environment:
 * - FIRECRAWL_API_KEY: Firecrawl API key
 * - OPENAI_API_KEY: For generating embeddings
 * - SUPABASE_URL: Auto-injected
 * - SUPABASE_SERVICE_ROLE_KEY: Auto-injected
 * - CRON_SHARED_SECRET: Shared token for pg_cron (sent as X-Cron-Token)
 *
 * Scheduling: Weekly via pg_cron (Sundays at 3 AM)
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Competitor domains to monitor (replace with your industry competitors)
const COMPETITOR_DOMAINS: Record<string, string[]> = {
  MARKET_A: [
    "competitor-1.example.com",
    "competitor-2.example.com",
    "competitor-3.example.com",
  ],
  MARKET_B: ["competitor-4.example.com", "competitor-5.example.com"],
};

// Pattern types we extract
type PatternType =
  | "cta"
  | "benefit"
  | "urgency"
  | "social_proof"
  | "price"
  | "feature";

// Firecrawl extraction schema for landing pages
const EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    headlines: {
      type: "array",
      items: { type: "string" },
      description: "All H1-H3 headlines on the page",
    },
    ctas: {
      type: "array",
      items: { type: "string" },
      description: "Call-to-action button and link texts",
    },
    value_propositions: {
      type: "array",
      items: { type: "string" },
      description: "Key value propositions and benefit statements",
    },
    urgency_triggers: {
      type: "array",
      items: { type: "string" },
      description: "Urgency or scarcity language (limited time, act now, etc.)",
    },
    social_proof: {
      type: "array",
      items: { type: "string" },
      description: "Testimonials, reviews, trust badges, customer counts",
    },
    pricing_mentions: {
      type: "array",
      items: { type: "string" },
      description: "Price-related messaging (free, save, discount, from X kr)",
    },
  },
  required: ["headlines", "ctas", "value_propositions"],
};

interface FirecrawlScrapeResponse {
  success: boolean;
  data?: {
    markdown?: string;
    metadata?: {
      title?: string;
      description?: string;
      ogTitle?: string;
      ogDescription?: string;
    };
    extract?: {
      headlines?: string[];
      ctas?: string[];
      value_propositions?: string[];
      urgency_triggers?: string[];
      social_proof?: string[];
      pricing_mentions?: string[];
    };
  };
  error?: string;
}

interface ExtractedPatterns {
  cta: string[];
  benefit: string[];
  urgency: string[];
  social_proof: string[];
  price: string[];
  feature: string[];
}

// Scrape a URL using Firecrawl /scrape endpoint with LLM extraction
async function scrapeWithFirecrawl(
  apiKey: string,
  url: string,
): Promise<FirecrawlScrapeResponse> {
  const response = await fetch("https://api.firecrawl.dev/v1/scrape", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      url,
      formats: ["markdown", "extract"],
      extract: {
        schema: EXTRACTION_SCHEMA,
      },
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    return {
      success: false,
      error: `Firecrawl error (${response.status}): ${error}`,
    };
  }

  return await response.json();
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

// Map extracted data to pattern types
function mapExtractedToPatterns(
  extract: FirecrawlScrapeResponse["data"],
): ExtractedPatterns {
  return {
    cta: extract?.extract?.ctas || [],
    benefit: extract?.extract?.value_propositions || [],
    urgency: extract?.extract?.urgency_triggers || [],
    social_proof: extract?.extract?.social_proof || [],
    price: extract?.extract?.pricing_mentions || [],
    feature: extract?.extract?.headlines || [], // Headlines often contain feature mentions
  };
}

// Extract domain from URL
function extractDomain(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// RPC call helper
async function rpcCall(
  supabase: ReturnType<typeof createClient>,
  functionName: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const { data, error } = await supabase.rpc(functionName, params);
  if (error) {
    throw new Error(`RPC ${functionName} failed: ${error.message}`);
  }
  return data;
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
  const firecrawlKey = Deno.env.get("FIRECRAWL_API_KEY");
  const openaiKey = Deno.env.get("OPENAI_API_KEY");

  if (!firecrawlKey) {
    return new Response(
      JSON.stringify({ error: "FIRECRAWL_API_KEY not configured" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  if (!openaiKey) {
    return new Response(
      JSON.stringify({ error: "OPENAI_API_KEY not configured" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  try {
    // Parse request body for options
    let mode = "competitors"; // 'competitors', 'test', 'internal'
    let testUrls: string[] = [];
    let markets: string[] = ["NO", "SE"];

    try {
      const body = await req.json();
      mode = body.mode || "competitors";
      testUrls = body.urls || [];
      markets = body.markets || ["NO", "SE"];
    } catch {
      // No body, use defaults
    }

    console.log(
      `Firecrawl research starting - mode: ${mode}, markets: ${markets.join(", ")}`,
    );

    // Set up Supabase client
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Build URL list based on mode
    let urlsToScrape: Array<{
      url: string;
      market: string;
      isCompetitor: boolean;
    }> = [];

    if (mode === "test" && testUrls.length > 0) {
      // Test mode: use provided URLs
      urlsToScrape = testUrls.map((url) => ({
        url,
        market: "GLOBAL",
        isCompetitor: true,
      }));
    } else if (mode === "competitors") {
      // Competitor mode: build from domain list
      for (const market of markets) {
        const domains = COMPETITOR_DOMAINS[market] || [];
        for (const domain of domains) {
          // Try both homepage and key landing pages
          const urls = [`https://${domain}/`, `https://www.${domain}/`];

          // Add market-specific pages for known competitors
          if (market === "NO") {
            urls.push(`https://${domain}/no/`);
            urls.push(`https://${domain}/nb/`);
          } else if (market === "SE") {
            urls.push(`https://${domain}/se/`);
            urls.push(`https://${domain}/sv/`);
          }

          // Dedupe and add first valid-looking URL
          const primaryUrl = urls[0];
          urlsToScrape.push({
            url: primaryUrl,
            market,
            isCompetitor: true,
          });
        }
      }
    } else if (mode === "internal") {
      // Internal mode: scrape our own landing pages for pattern extraction
      // This would pull from ads.final_urls in the database
      console.log(
        "Internal mode: fetching our landing page URLs from database...",
      );

      // Get unique final URLs from our ads
      const { data: adUrls, error: urlError } = await supabase
        .from("google_ads_api.ads")
        .select("final_urls")
        .not("final_urls", "is", null);

      if (urlError) {
        console.error("Failed to fetch internal URLs:", urlError);
      } else if (adUrls) {
        const uniqueUrls = new Set<string>();
        for (const row of adUrls) {
          const urls = row.final_urls as string[];
          if (urls) {
            for (const url of urls) {
              uniqueUrls.add(url);
            }
          }
        }

        for (const url of uniqueUrls) {
          urlsToScrape.push({
            url,
            market: "GLOBAL", // Our URLs serve both markets
            isCompetitor: false,
          });
        }
      }
    }

    console.log(`URLs to scrape: ${urlsToScrape.length}`);

    // Counters
    let pagesScraped = 0;
    let pagesFailed = 0;
    let patternsExtracted = 0;
    let patternsStored = 0;
    let insightsStored = 0;

    // Process each URL
    for (const { url, market, isCompetitor } of urlsToScrape) {
      const domain = extractDomain(url);
      console.log(`  Scraping: ${url} (${market})`);

      try {
        // Scrape with Firecrawl
        const result = await scrapeWithFirecrawl(firecrawlKey, url);

        if (!result.success || !result.data) {
          console.error(`    Failed: ${result.error || "No data"}`);
          pagesFailed++;
          continue;
        }

        pagesScraped++;

        // Store competitor insight
        try {
          const patterns = mapExtractedToPatterns(result.data);

          await rpcCall(supabase, "google_ads_upsert_competitor_insight", {
            p_url: url,
            p_domain: domain,
            p_title:
              result.data.metadata?.title ||
              result.data.metadata?.ogTitle ||
              null,
            p_meta_description:
              result.data.metadata?.description ||
              result.data.metadata?.ogDescription ||
              null,
            p_h1_headlines: patterns.feature.slice(0, 10), // First 10 headlines
            p_cta_texts: patterns.cta.slice(0, 20),
            p_value_propositions: patterns.benefit.slice(0, 20),
            p_raw_content: result.data.markdown?.substring(0, 50000) || null, // Limit raw content
            p_market: market === "GLOBAL" ? null : market,
            p_is_competitor: isCompetitor,
          });
          insightsStored++;
        } catch (err) {
          console.error(`    Failed to store insight:`, err);
        }

        // Extract and store individual patterns
        const extractedPatterns = mapExtractedToPatterns(result.data);

        for (const [patternType, texts] of Object.entries(extractedPatterns)) {
          for (const text of texts) {
            if (!text || text.length < 5 || text.length > 200) continue; // Skip very short/long

            patternsExtracted++;

            try {
              // Generate embedding for the pattern
              const embedding = await generateEmbedding(openaiKey, text);

              // Format embedding for Supabase (pgvector expects array format)
              const embeddingParam = embedding
                ? `[${embedding.join(",")}]`
                : null;

              await rpcCall(supabase, "google_ads_upsert_pattern", {
                p_pattern_type: patternType as PatternType,
                p_pattern_text: text,
                p_source_type: isCompetitor
                  ? "competitor"
                  : "industry_research",
                p_source_url: url,
                p_source_asset_id: null,
                p_customer_id: null, // Competitor patterns aren't customer-specific
                p_market: market === "GLOBAL" ? null : market,
                p_avg_ctr_index: null, // Only for internal top performers
                p_confidence_score: 0.7, // Default confidence for scraped data
                p_embedding: embeddingParam,
              });
              patternsStored++;
            } catch (err) {
              // Pattern upsert might fail for duplicates, which is fine
              console.error(`    Pattern upsert failed:`, err);
            }
          }
        }

        console.log(
          `    Extracted ${patternsExtracted} patterns from ${domain}`,
        );

        // Rate limit: small delay between scrapes to be respectful
        await new Promise((resolve) => setTimeout(resolve, 1000));
      } catch (err) {
        console.error(`    Error scraping ${url}:`, err);
        pagesFailed++;
      }
    }

    const result = {
      status: "success",
      mode,
      markets,
      urlsAttempted: urlsToScrape.length,
      pagesScraped,
      pagesFailed,
      patternsExtracted,
      patternsStored,
      insightsStored,
      timestamp: new Date().toISOString(),
    };

    console.log("Firecrawl research complete:", result);

    return new Response(JSON.stringify(result), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Firecrawl research error:", error);
    return new Response(
      JSON.stringify({ error: "Research failed", details: String(error) }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});
