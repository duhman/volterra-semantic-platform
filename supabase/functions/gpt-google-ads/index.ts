/**
 * GPT Google Ads Edge Function
 *
 * Campaign analytics and insights for Google Ads GPT.
 *
 * POST /functions/v1/gpt-google-ads
 * Headers: X-API-Key: <api_key>
 * Body: { action: string, customerId?: string, startDate?: string, endDate?: string }
 */

import {
  handleCors,
  jsonResponse,
  errorResponse,
  verifyGptAuth,
  createServiceClient,
  generateEmbedding,
} from "../_shared/index.ts";

interface GoogleAdsRequest {
  action:
    | "accounts"
    | "campaigns"
    | "insights"
    | "keywords"
    | "compare"
    | "search_terms"
    // Phase 2 actions
    | "ads"
    | "quality_scores"
    | "budget_analysis"
    | "ad_improvements"
    // Phase 3 actions
    | "asset_analysis"
    // Phase 4 actions
    | "pattern_library"
    // Phase 5 actions (SEM competitor insights)
    | "search_patterns"
    | "competitor_gaps"
    // Phase 6 actions (Auction Insights)
    | "auction_insights"
    | "compare_competitors";
  customerId?: string;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  limit?: number; // For keywords, search_terms, ads, quality_scores actions
  orderBy?: "impressions" | "clicks" | "cost" | "conversions" | "ctr"; // For keywords, search_terms, ads
  minImpressions?: number; // For search_terms, quality_scores actions
  // Compare action parameters
  period1Start?: string; // YYYY-MM-DD
  period1End?: string; // YYYY-MM-DD
  period2Start?: string; // YYYY-MM-DD
  period2End?: string; // YYYY-MM-DD
  // Phase 2: ads action parameters
  // Can be a shortcut string ("excludeExcellent", "needsImprovement", "belowAverage")
  // or an explicit array of strengths
  adStrengthFilter?:
    | "excludeExcellent"
    | "needsImprovement"
    | "belowAverage"
    | ("EXCELLENT" | "GOOD" | "AVERAGE" | "POOR" | "PENDING")[];
  // Phase 2: quality_scores action parameters
  qualityScoreMax?: number; // Only show keywords with QS <= this value (e.g., 7)
  // Phase 2: ad_improvements action parameters
  excludeExcellent?: boolean; // Default true - exclude ads with EXCELLENT strength
  // Phase 3: asset_analysis action parameters
  fieldType?: "HEADLINE" | "DESCRIPTION"; // Filter by asset type
  analysisType?: "all" | "underperformers" | "top_performers"; // Filter by performance tier
  // Phase 4: pattern_library action parameters
  patternType?:
    | "cta"
    | "benefit"
    | "urgency"
    | "social_proof"
    | "price"
    | "feature";
  sourceType?: "all" | "internal" | "competitor" | "industry_research";
  market?: "NO" | "SE"; // Filter by market (Norway or Sweden)
  // Phase 5: search_patterns action parameters
  query?: string; // Free-text query for semantic search
  // Phase 5: competitor_gaps action parameters
  similarityThreshold?: number; // Default 0.85 - patterns below this are "gaps"
  // Phase 6: auction_insights action parameters
  excludeSelf?: boolean; // Default true - exclude your own metrics from competitor list
  // Phase 6: compare_competitors action parameters
  competitorDomain?: string; // Domain to compare against (e.g., "mer.eco")
}

// Currency code to symbol/prefix mapping
const CURRENCY_FORMATS: Record<string, string> = {
  NOK: "NOK",
  SEK: "SEK",
  EUR: "EUR",
  USD: "USD",
  DKK: "DKK",
  GBP: "GBP",
};

// Ad strength filter convenience shortcuts
const AD_STRENGTH_SHORTCUTS: Record<string, string[]> = {
  excludeExcellent: ["GOOD", "AVERAGE", "POOR", "PENDING"],
  needsImprovement: ["AVERAGE", "POOR", "PENDING"],
  belowAverage: ["POOR", "PENDING"],
};

/**
 * Expand ad strength filter from shortcut or normalize array
 * Handles: string shortcuts, explicit arrays, and single values
 */
function expandAdStrengthFilter(
  filter: string | string[] | null | undefined,
): string[] | null {
  if (!filter) return null;

  // Handle convenience shortcuts (e.g., "excludeExcellent")
  if (typeof filter === "string") {
    const shortcut = AD_STRENGTH_SHORTCUTS[filter];
    if (shortcut) return shortcut;
    // Single value as string - normalize to array
    return [filter.toUpperCase()];
  }

  // Already an array - normalize to uppercase
  return filter.map((s) => s.toUpperCase());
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
    const auth = await verifyGptAuth(req, "google-ads");
    if (!auth) {
      return errorResponse("Unauthorized", 401);
    }

    // Parse request body
    const body: GoogleAdsRequest = await req.json();

    if (!body.action) {
      return errorResponse(
        "Missing action parameter. Use: accounts, campaigns, insights, keywords, compare, search_terms, ads, quality_scores, budget_analysis, ad_improvements, or asset_analysis",
      );
    }

    const supabase = createServiceClient();

    switch (body.action) {
      case "accounts": {
        // Get all accounts with campaign counts
        const { data, error } = await supabase.rpc("google_ads_get_accounts");

        if (error) {
          console.error("Accounts query error:", error);
          return errorResponse(
            "Failed to fetch accounts: " + error.message,
            500,
          );
        }

        return jsonResponse({
          accounts: (data || []).map((a: Record<string, unknown>) => ({
            customerId: a.customer_id,
            name: a.descriptive_name,
            currency: a.currency_code,
            timeZone: a.time_zone,
            campaignCount: a.campaign_count,
            lastUpdated: a.updated_at,
          })),
          count: (data || []).length,
        });
      }

      case "campaigns": {
        if (!body.customerId) {
          return errorResponse("Missing customerId for campaigns action");
        }

        // Fetch account currency for proper formatting
        const currency = await getAccountCurrency(supabase, body.customerId);

        const { data, error } = await supabase.rpc("google_ads_get_campaigns", {
          p_customer_id: body.customerId,
          p_start_date: body.startDate || null,
          p_end_date: body.endDate || null,
        });

        if (error) {
          console.error("Campaigns query error:", error);
          return errorResponse(
            "Failed to fetch campaigns: " + error.message,
            500,
          );
        }

        return jsonResponse({
          customerId: body.customerId,
          currency,
          dateRange: {
            start: body.startDate || "last 30 days",
            end: body.endDate || "today",
          },
          campaigns: (data || []).map((c: Record<string, unknown>) => ({
            campaignId: c.campaign_id,
            name: c.name,
            status: c.status,
            type: c.type,
            budget: formatMicros(c.budget_amount_micros as number, currency),
            metrics: {
              impressions: c.impressions,
              clicks: c.clicks,
              cost: formatMicros(c.cost_micros as number, currency),
              conversions: c.conversions,
              conversionValue: c.conversion_value,
              ctr: (c.ctr as number)?.toFixed(2) + "%",
              cpc: formatMicros(c.cpc_micros as number, currency),
              cpa: formatMicros(c.cpa_micros as number, currency),
              roas: (c.roas as number)?.toFixed(2) + "x",
            },
          })),
          count: (data || []).length,
        });
      }

      case "insights": {
        if (!body.customerId) {
          return errorResponse("Missing customerId for insights action");
        }

        // Fetch account currency for proper formatting
        const currency = await getAccountCurrency(supabase, body.customerId);

        const { data, error } = await supabase.rpc("google_ads_get_insights", {
          p_customer_id: body.customerId,
          p_start_date: body.startDate || null,
          p_end_date: body.endDate || null,
        });

        if (error) {
          console.error("Insights query error:", error);
          return errorResponse(
            "Failed to fetch insights: " + error.message,
            500,
          );
        }

        const insights = data?.[0] || {};

        return jsonResponse({
          customerId: body.customerId,
          currency,
          dateRange: {
            start: body.startDate || "last 30 days",
            end: body.endDate || "today",
          },
          summary: {
            totalImpressions: insights.total_impressions || 0,
            totalClicks: insights.total_clicks || 0,
            totalSpend: formatMicros(
              insights.total_cost_micros as number,
              currency,
            ),
            totalConversions: insights.total_conversions || 0,
            totalConversionValue: insights.total_conversion_value || 0,
          },
          performance: {
            avgCtr: (insights.avg_ctr || 0).toFixed(2) + "%",
            avgCpc: formatMicros(insights.avg_cpc_micros as number, currency),
            avgCpa: formatMicros(insights.avg_cpa_micros as number, currency),
            overallRoas: (insights.overall_roas || 0).toFixed(2) + "x",
          },
          campaigns: {
            active: insights.active_campaigns || 0,
            totalBudget: formatMicros(
              insights.total_budget_micros as number,
              currency,
            ),
          },
        });
      }

      case "keywords": {
        if (!body.customerId) {
          return errorResponse("Missing customerId for keywords action");
        }

        // Fetch account currency for proper formatting
        const currency = await getAccountCurrency(supabase, body.customerId);

        const { data, error } = await supabase.rpc("google_ads_get_keywords", {
          p_customer_id: body.customerId,
          p_start_date: body.startDate || null,
          p_end_date: body.endDate || null,
          p_limit: body.limit || 20,
          p_order_by: body.orderBy || "impressions",
        });

        if (error) {
          console.error("Keywords query error:", error);
          return errorResponse(
            "Failed to fetch keywords: " + error.message,
            500,
          );
        }

        return jsonResponse({
          customerId: body.customerId,
          currency,
          dateRange: {
            start: body.startDate || "last 30 days",
            end: body.endDate || "today",
          },
          orderBy: body.orderBy || "impressions",
          keywords: (data || []).map((k: Record<string, unknown>) => ({
            keywordId: k.keyword_id,
            keywordText: k.keyword_text,
            matchType: k.match_type,
            campaignName: k.campaign_name,
            adGroupName: k.ad_group_name,
            metrics: {
              impressions: k.impressions,
              clicks: k.clicks,
              cost: formatMicros(k.cost_micros as number, currency),
              conversions: k.conversions,
              conversionValue: k.conversion_value,
              ctr: (k.ctr as number)?.toFixed(2) + "%",
              cpc: formatMicros(k.cpc_micros as number, currency),
              cpa: formatMicros(k.cpa_micros as number, currency),
            },
          })),
          count: (data || []).length,
        });
      }

      case "compare": {
        if (!body.customerId) {
          return errorResponse("Missing customerId for compare action");
        }
        if (
          !body.period1Start ||
          !body.period1End ||
          !body.period2Start ||
          !body.period2End
        ) {
          return errorResponse(
            "Missing period parameters. Required: period1Start, period1End, period2Start, period2End (YYYY-MM-DD)",
          );
        }

        const currency = await getAccountCurrency(supabase, body.customerId);

        const { data, error } = await supabase.rpc(
          "google_ads_compare_periods",
          {
            p_customer_id: body.customerId,
            p_period1_start: body.period1Start,
            p_period1_end: body.period1End,
            p_period2_start: body.period2Start,
            p_period2_end: body.period2End,
          },
        );

        if (error) {
          console.error("Compare query error:", error);
          return errorResponse(
            "Failed to compare periods: " + error.message,
            500,
          );
        }

        // Transform the flat results into a more usable format
        const comparison: Record<
          string,
          {
            period1: string;
            period2: string;
            change: string | null;
            changePercent: string | null;
            trend: string;
          }
        > = {};

        for (const row of data || []) {
          const metric = row.metric as string;
          const p1 = row.period1_value as number;
          const p2 = row.period2_value as number;
          const changeAbs = row.change_absolute as number | null;
          const changePct = row.change_percent as number | null;
          const trend = row.trend as string;

          // Format values based on metric type
          let period1Formatted: string;
          let period2Formatted: string;
          let changeFormatted: string | null = null;

          if (metric === "ctr") {
            period1Formatted = p1.toFixed(2) + "%";
            period2Formatted = p2.toFixed(2) + "%";
          } else if (metric === "cost" || metric === "cpc") {
            period1Formatted = formatMicros(p1 * 1_000_000, currency);
            period2Formatted = formatMicros(p2 * 1_000_000, currency);
            if (changeAbs !== null) {
              changeFormatted = formatMicros(changeAbs * 1_000_000, currency);
            }
          } else if (metric === "roas") {
            period1Formatted = p1.toFixed(2) + "x";
            period2Formatted = p2.toFixed(2) + "x";
          } else {
            period1Formatted = Math.round(p1).toLocaleString();
            period2Formatted = Math.round(p2).toLocaleString();
            if (changeAbs !== null) {
              changeFormatted =
                (changeAbs >= 0 ? "+" : "") +
                Math.round(changeAbs).toLocaleString();
            }
          }

          comparison[metric] = {
            period1: period1Formatted,
            period2: period2Formatted,
            change: changeFormatted,
            changePercent:
              changePct !== null
                ? (changePct >= 0 ? "+" : "") + changePct.toFixed(1) + "%"
                : null,
            trend: trend === "up" ? "↑" : trend === "down" ? "↓" : "→",
          };
        }

        return jsonResponse({
          customerId: body.customerId,
          currency,
          period1: {
            start: body.period1Start,
            end: body.period1End,
          },
          period2: {
            start: body.period2Start,
            end: body.period2End,
          },
          comparison,
          analysisGuidance: {
            normalVariance: "CTR ±20%, CPC ±15%, Conversions ±25%",
            warningZone: ">30% change warrants investigation",
            redFlag: ">50% drop requires immediate attention",
          },
        });
      }

      case "search_terms": {
        if (!body.customerId) {
          return errorResponse("Missing customerId for search_terms action");
        }

        const currency = await getAccountCurrency(supabase, body.customerId);

        const { data, error } = await supabase.rpc(
          "google_ads_get_search_terms",
          {
            p_customer_id: body.customerId,
            p_start_date: body.startDate || null,
            p_end_date: body.endDate || null,
            p_min_impressions: body.minImpressions || 10,
            p_limit: body.limit || 50,
            p_order_by: body.orderBy || "impressions",
          },
        );

        if (error) {
          console.error("Search terms query error:", error);
          return errorResponse(
            "Failed to fetch search terms: " + error.message,
            500,
          );
        }

        return jsonResponse({
          customerId: body.customerId,
          currency,
          dateRange: {
            start: body.startDate || "last 7 days",
            end: body.endDate || "today",
          },
          filters: {
            minImpressions: body.minImpressions || 10,
            orderBy: body.orderBy || "impressions",
          },
          searchTerms: (data || []).map((st: Record<string, unknown>) => ({
            searchTerm: st.search_term,
            matchType: st.query_match_type,
            campaignId: st.campaign_id,
            adGroupId: st.ad_group_id,
            metrics: {
              impressions: st.impressions,
              clicks: st.clicks,
              cost: formatMicros(st.cost_micros as number, currency),
              conversions: st.conversions,
              conversionValue: st.conversion_value,
              ctr: ((st.ctr as number) || 0).toFixed(2) + "%",
              cpc: formatMicros(st.cpc_micros as number, currency),
            },
          })),
          count: (data || []).length,
          analysisGuidance: {
            negativeKeywordCriteria: [
              "High impressions, zero conversions",
              "High cost, low conversion rate",
              "Irrelevant/off-brand terms",
              "Competitor brand terms (if not targeting)",
            ],
            matchTypeRecommendation:
              "Use exact match for high-value negatives, phrase match for categories",
          },
        });
      }

      // ==================== Phase 2 Actions ====================

      case "ads": {
        // Get RSA ads with performance metrics and ad strength
        if (!body.customerId) {
          return errorResponse("Missing customerId for ads action");
        }

        const currency = await getAccountCurrency(supabase, body.customerId);

        // Expand filter shortcuts (e.g., "excludeExcellent" → ["GOOD", "AVERAGE", "POOR", "PENDING"])
        const expandedFilter = expandAdStrengthFilter(body.adStrengthFilter);

        const { data, error } = await supabase.rpc("google_ads_get_ads", {
          p_customer_id: body.customerId,
          p_start_date: body.startDate || null,
          p_end_date: body.endDate || null,
          p_limit: body.limit || 20,
          p_order_by: body.orderBy || "impressions",
          p_ad_strength_filter: expandedFilter,
        });

        if (error) {
          console.error("Ads query error:", error);
          return errorResponse("Failed to fetch ads: " + error.message, 500);
        }

        // Provide helpful context when no ads match the filter
        if ((data || []).length === 0 && body.adStrengthFilter) {
          // Get available ad strengths in this account for context
          const { data: allAds } = await supabase.rpc("google_ads_get_ads", {
            p_customer_id: body.customerId,
            p_start_date: body.startDate || null,
            p_end_date: body.endDate || null,
            p_limit: 100,
            p_order_by: "impressions",
            p_ad_strength_filter: null,
          });

          const strengthCounts: Record<string, number> = {};
          for (const ad of allAds || []) {
            const strength = (ad.ad_strength as string) || "UNKNOWN";
            strengthCounts[strength] = (strengthCounts[strength] || 0) + 1;
          }

          return jsonResponse({
            customerId: body.customerId,
            currency,
            dateRange: {
              start: body.startDate || "last 30 days",
              end: body.endDate || "today",
            },
            filters: {
              adStrengthFilter: body.adStrengthFilter,
              expandedTo: expandedFilter,
              orderBy: body.orderBy || "impressions",
            },
            ads: [],
            count: 0,
            message: `No ads match the filter "${body.adStrengthFilter}"`,
            availableStrengths: strengthCounts,
            suggestion:
              Object.keys(strengthCounts).length > 0
                ? `This account has ${(allAds || []).length} ads with these strengths: ${Object.entries(
                    strengthCounts,
                  )
                    .map(([k, v]) => `${k} (${v})`)
                    .join(", ")}`
                : "No ads found in this account",
          });
        }

        return jsonResponse({
          customerId: body.customerId,
          currency,
          dateRange: {
            start: body.startDate || "last 30 days",
            end: body.endDate || "today",
          },
          filters: {
            adStrengthFilter: body.adStrengthFilter || "all",
            expandedTo: expandedFilter,
            orderBy: body.orderBy || "impressions",
          },
          ads: (data || []).map((ad: Record<string, unknown>) => ({
            adId: ad.ad_id,
            adType: ad.ad_type,
            status: ad.status,
            adStrength: ad.ad_strength,
            creative: {
              headlines: ad.headlines,
              descriptions: ad.descriptions,
              headlineCount: ad.headline_count,
              descriptionCount: ad.description_count,
              finalUrls: ad.final_urls,
            },
            placement: {
              campaignName: ad.campaign_name,
              adGroupName: ad.ad_group_name,
            },
            metrics: {
              impressions: ad.impressions,
              clicks: ad.clicks,
              cost: formatMicros(ad.cost_micros as number, currency),
              conversions: ad.conversions,
              conversionValue: ad.conversion_value,
              ctr: ((ad.ctr as number) || 0).toFixed(2) + "%",
              cpc: formatMicros(ad.cpc_micros as number, currency),
              cpa: formatMicros(ad.cpa_micros as number, currency),
              roas: ((ad.roas as number) || 0).toFixed(2) + "x",
            },
          })),
          count: (data || []).length,
          analysisGuidance: {
            adStrengthLevels: [
              "EXCELLENT - Optimal headline/description variety",
              "GOOD - Minor improvements possible",
              "AVERAGE - Add more headlines/descriptions",
              "POOR - Needs significant improvement",
            ],
            rsaBestPractices: [
              "Use 10-15 unique headlines",
              "Use 3-4 descriptions",
              "Include keywords in headlines",
              "Avoid excessive pinning",
            ],
          },
        });
      }

      case "quality_scores": {
        // Get keywords with Quality Score breakdown
        if (!body.customerId) {
          return errorResponse("Missing customerId for quality_scores action");
        }

        const currency = await getAccountCurrency(supabase, body.customerId);

        const { data, error } = await supabase.rpc(
          "google_ads_get_quality_scores",
          {
            p_customer_id: body.customerId,
            p_limit: body.limit || 50,
            p_min_impressions: body.minImpressions || 100,
            p_quality_score_max: body.qualityScoreMax || null,
          },
        );

        if (error) {
          console.error("Quality scores query error:", error);
          return errorResponse(
            "Failed to fetch quality scores: " + error.message,
            500,
          );
        }

        return jsonResponse({
          customerId: body.customerId,
          currency,
          filters: {
            minImpressions: body.minImpressions || 100,
            qualityScoreMax: body.qualityScoreMax || "all",
          },
          keywords: (data || []).map((k: Record<string, unknown>) => ({
            keywordId: k.keyword_id,
            keywordText: k.keyword_text,
            matchType: k.match_type,
            placement: {
              campaignName: k.campaign_name,
              adGroupName: k.ad_group_name,
            },
            qualityScore: {
              overall: k.quality_score,
              components: {
                adRelevance: k.creative_quality_score,
                landingPageExperience: k.post_click_quality_score,
                expectedCtr: k.search_predicted_ctr,
              },
            },
            improvementPriority: k.improvement_priority,
            metrics: {
              impressions: k.impressions,
              clicks: k.clicks,
              cost: formatMicros(k.cost_micros as number, currency),
              conversions: k.conversions,
              ctr: ((k.ctr as number) || 0).toFixed(2) + "%",
            },
          })),
          count: (data || []).length,
          analysisGuidance: {
            priorityLevels: {
              HIGH: "QS ≤4 with >1000 impressions",
              MEDIUM: "QS ≤6 with >500 impressions",
              LOW: "Other keywords",
            },
            componentActions: {
              adRelevance:
                "Improve ad copy to match keyword intent, add keyword to headlines",
              landingPageExperience:
                "Improve page speed, content relevance, mobile experience",
              expectedCtr:
                "Write more compelling headlines, add unique value propositions",
            },
            qsImpact: "Each QS point can reduce CPC by ~10-15%",
          },
        });
      }

      case "budget_analysis": {
        // Get budget utilization with shift recommendations
        if (!body.customerId) {
          return errorResponse("Missing customerId for budget_analysis action");
        }

        const currency = await getAccountCurrency(supabase, body.customerId);

        const { data, error } = await supabase.rpc(
          "google_ads_get_budget_analysis",
          {
            p_customer_id: body.customerId,
            p_start_date: body.startDate || null,
            p_end_date: body.endDate || null,
          },
        );

        if (error) {
          console.error("Budget analysis query error:", error);
          return errorResponse(
            "Failed to fetch budget analysis: " + error.message,
            500,
          );
        }

        return jsonResponse({
          customerId: body.customerId,
          currency,
          dateRange: {
            start: body.startDate || "last 7 days",
            end: body.endDate || "today",
          },
          campaigns: (data || []).map((c: Record<string, unknown>) => ({
            campaignId: c.campaign_id,
            campaignName: c.campaign_name,
            status: c.status,
            budget: {
              avgDaily: formatMicros(
                (c.avg_daily_budget as number) * 1_000_000,
                currency,
              ),
              avgDailySpend: formatMicros(
                (c.avg_daily_spend as number) * 1_000_000,
                currency,
              ),
              totalBudget: formatMicros(c.total_budget as number, currency),
              totalSpend: formatMicros(c.total_spend as number, currency),
            },
            utilization: {
              avgPercent:
                ((c.avg_utilization_pct as number) || 0).toFixed(1) + "%",
              daysLimited: c.days_limited,
              totalDays: c.total_days,
            },
            performance: {
              conversions: c.conversions,
              conversionValue: c.conversion_value,
              roas: ((c.roas as number) || 0).toFixed(2) + "x",
            },
            recommendation: c.recommendation,
          })),
          count: (data || []).length,
          analysisGuidance: {
            recommendationMatrix: {
              INCREASE_BUDGET:
                "Utilization >95%, ROAS >2x → Increase budget to capture more conversions",
              INVESTIGATE:
                "Utilization >95%, ROAS <1x → High spend with poor returns, review targeting",
              EXPAND_TARGETING:
                "Utilization <50%, ROAS >2x → Good performance but under-spending, broaden reach",
              REDUCE_OR_PAUSE:
                "Utilization <50%, ROAS <1x → Low spend and poor returns, consider pausing",
              MAINTAIN: "Budget utilization and ROAS are balanced",
            },
            budgetShiftPriority: [
              "Shift from REDUCE_OR_PAUSE to INCREASE_BUDGET campaigns",
              "Consider expanding EXPAND_TARGETING campaigns",
              "Review INVESTIGATE campaigns for targeting issues",
            ],
          },
        });
      }

      case "ad_improvements": {
        // Get ads needing improvement with specific suggestions + asset analysis
        if (!body.customerId) {
          return errorResponse("Missing customerId for ad_improvements action");
        }

        const currency = await getAccountCurrency(supabase, body.customerId);

        // Fetch structural improvements
        const { data, error } = await supabase.rpc(
          "google_ads_get_ad_improvements",
          {
            p_customer_id: body.customerId,
            p_exclude_excellent: body.excludeExcellent !== false, // Default true
          },
        );

        if (error) {
          console.error("Ad improvements query error:", error);
          return errorResponse(
            "Failed to fetch ad improvements: " + error.message,
            500,
          );
        }

        // Fetch asset-level analysis (best/worst headlines, optimization score)
        const { data: assetSummary } = await supabase.rpc(
          "google_ads_get_ad_asset_summary",
          {
            p_customer_id: body.customerId,
            p_start_date: body.startDate || null,
            p_end_date: body.endDate || null,
          },
        );

        // Build asset summary lookup by ad_id
        const assetSummaryMap = new Map<string, Record<string, unknown>>();
        for (const summary of assetSummary || []) {
          assetSummaryMap.set(summary.ad_id, summary);
        }

        return jsonResponse({
          customerId: body.customerId,
          currency,
          filters: {
            excludeExcellent: body.excludeExcellent !== false,
          },
          ads: (data || []).map((ad: Record<string, unknown>) => {
            const assetData = assetSummaryMap.get(ad.ad_id as string);
            return {
              adId: ad.ad_id,
              adStrength: ad.ad_strength,
              creative: {
                headlineCount: ad.headline_count,
                descriptionCount: ad.description_count,
                hasPinning: ad.has_pinning,
              },
              placement: {
                campaignName: ad.campaign_name,
                adGroupName: ad.ad_group_name,
              },
              metrics: {
                impressions: ad.impressions,
                clicks: ad.clicks,
                ctr: ((ad.ctr as number) || 0).toFixed(2) + "%",
              },
              suggestions: ad.suggestions,
              // Phase 3: Asset-level analysis (when available)
              assetAnalysis: assetData
                ? {
                    optimizationScore: assetData.optimization_score,
                    headlines: {
                      total: assetData.total_headlines,
                      top: assetData.top_headlines,
                      poor: assetData.poor_headlines,
                      best: assetData.best_headline,
                      worst: assetData.worst_headline,
                    },
                    descriptions: {
                      total: assetData.total_descriptions,
                      top: assetData.top_descriptions,
                      poor: assetData.poor_descriptions,
                      best: assetData.best_description,
                      worst: assetData.worst_description,
                    },
                  }
                : null,
            };
          }),
          count: (data || []).length,
          analysisGuidance: {
            strengthPriority: [
              "POOR - Fix immediately, significant performance impact",
              "AVERAGE - Improve within 2 weeks",
              "GOOD - Optimize when time permits",
              "PENDING - New ad, allow learning period",
            ],
            quickWins: [
              "Add headlines up to 15 max",
              "Add descriptions up to 4 max",
              "Remove excessive pinning",
              "Include unique value props",
              "Add keyword variations",
            ],
            assetTips: [
              "Replace 'worst' headlines with variations of 'best' performers",
              "Assets marked 'poor' have CTR <70% of ad average",
              "Assets marked 'top' have CTR >130% of ad average",
              "Optimization score: 50=average, >70=good, <30=needs work",
            ],
          },
        });
      }

      // Phase 3: Asset-level performance analysis
      case "asset_analysis": {
        // Analyze individual headline/description performance with CTR index
        if (!body.customerId) {
          return errorResponse("Missing customerId for asset_analysis action");
        }

        const currency = await getAccountCurrency(supabase, body.customerId);

        const { data, error } = await supabase.rpc(
          "google_ads_get_asset_performance",
          {
            p_customer_id: body.customerId,
            p_start_date: body.startDate || null,
            p_end_date: body.endDate || null,
            p_field_type: body.fieldType || null,
            p_min_impressions: body.minImpressions || 100,
            p_analysis_type: body.analysisType || "all",
            p_limit: body.limit || 50,
          },
        );

        if (error) {
          console.error("Asset analysis query error:", error);
          return errorResponse(
            "Failed to fetch asset analysis: " + error.message,
            500,
          );
        }

        return jsonResponse({
          customerId: body.customerId,
          currency,
          dateRange: {
            start: body.startDate || "last 30 days",
            end: body.endDate || "today",
          },
          filters: {
            fieldType: body.fieldType || "all",
            analysisType: body.analysisType || "all",
            minImpressions: body.minImpressions || 100,
          },
          assets: (data || []).map((a: Record<string, unknown>) => ({
            assetId: a.asset_id,
            fieldType: a.field_type,
            text: a.asset_text,
            pinnedPosition: a.pinned_position,
            placement: {
              adId: a.ad_id,
              campaignName: a.campaign_name,
              adGroupName: a.ad_group_name,
            },
            metrics: {
              impressions: a.impressions,
              clicks: a.clicks,
              cost: formatMicros(a.cost_micros as number, currency),
              conversions: a.conversions,
              ctr: ((a.ctr as number) || 0).toFixed(2) + "%",
            },
            performance: {
              accountAvgCtr:
                ((a.account_avg_ctr as number) || 0).toFixed(2) + "%",
              ctrIndex: a.ctr_index, // >1 = above avg, <1 = below avg
              tier: a.performance_tier, // TOP, ABOVE_AVG, AVERAGE, BELOW_AVG, POOR
              suggestedAction: a.suggested_action,
            },
          })),
          count: (data || []).length,
          analysisGuidance: {
            ctrIndexExplanation:
              "CTR Index = Asset CTR / Account Avg CTR. Values >1 indicate above-average performance.",
            performanceTiers: {
              TOP: ">1.5x avg - Scale this messaging pattern",
              ABOVE_AVG: "1.1-1.5x avg - Create variations of this asset",
              AVERAGE: "0.9-1.1x avg - Monitor, acceptable performance",
              BELOW_AVG: "0.5-0.9x avg - Consider rewriting or replacing",
              POOR: "<0.5x avg - Replace immediately",
            },
            dataAvailability:
              "Asset-level metrics only available from June 5, 2025 onwards",
          },
        });
      }

      // Phase 4: Pattern library for messaging intelligence
      case "pattern_library": {
        // Get winning messaging patterns from internal top performers and competitors
        // Map source type filter to database value
        let sourceTypeFilter: string | null = null;
        if (body.sourceType === "internal") {
          sourceTypeFilter = "internal_top_performer";
        } else if (body.sourceType === "competitor") {
          sourceTypeFilter = "competitor";
        } else if (body.sourceType === "industry_research") {
          sourceTypeFilter = "industry_research";
        }

        const { data, error } = await supabase.rpc("google_ads_get_patterns", {
          p_pattern_type: body.patternType || null,
          p_source_type: sourceTypeFilter,
          p_market: body.market || null,
          p_customer_id: body.customerId || null,
          p_limit: body.limit || 50,
        });

        if (error) {
          console.error("Pattern library query error:", error);
          return errorResponse(
            "Failed to fetch patterns: " + error.message,
            500,
          );
        }

        // Get pattern stats summary
        const { data: stats } = await supabase.rpc(
          "google_ads_get_pattern_stats",
          {
            p_customer_id: body.customerId || null,
            p_market: body.market || null,
          },
        );

        const statsData = stats?.[0] || {};

        return jsonResponse({
          filters: {
            patternType: body.patternType || "all",
            sourceType: body.sourceType || "all",
            market: body.market || "all",
            customerId: body.customerId || null,
          },
          patterns: (data || []).map((p: Record<string, unknown>) => ({
            id: p.id,
            type: p.pattern_type,
            text: p.pattern_text,
            source: p.source_type,
            sourceUrl: p.source_url,
            market: p.market,
            performance: {
              avgCtrIndex: p.avg_ctr_index,
              occurrenceCount: p.occurrence_count,
              confidenceScore: p.confidence_score,
            },
            createdAt: p.created_at,
          })),
          count: (data || []).length,
          summary: {
            totalPatterns: statsData.total_patterns || 0,
            byType: statsData.by_type || {},
            bySource: statsData.by_source || {},
            topInternalCtrIndex: statsData.top_internal_ctr_index,
            avgCompetitorConfidence: statsData.avg_competitor_confidence,
          },
          analysisGuidance: {
            patternTypes: {
              cta: "Call-to-action patterns (e.g., 'Get Your Free Quote')",
              benefit: "Value proposition statements (e.g., 'Save up to 50%')",
              urgency: "Urgency/scarcity language (e.g., 'Limited time offer')",
              social_proof:
                "Trust signals (e.g., 'Trusted by 10,000+ customers')",
              price: "Pricing messaging (e.g., 'From only 99 kr/month')",
              feature: "Product features (e.g., 'Fast charging up to 22kW')",
            },
            sourceTypes: {
              internal_top_performer:
                "Patterns from your best-performing headlines (CTR index >1.5)",
              competitor: "Patterns extracted from competitor landing pages",
              industry_research: "General industry best practices",
            },
            usage: [
              "Use patterns with high CTR index (>1.3) as templates for new headlines",
              "Combine patterns from different types (e.g., benefit + urgency)",
              "Test competitor patterns that don't appear in your current ads",
              "Market-specific patterns (NO/SE) may perform better in respective markets",
            ],
          },
        });
      }

      // Phase 5: Semantic pattern search
      case "search_patterns": {
        // Semantic search for patterns similar to a query text
        if (!body.query) {
          return errorResponse(
            "Missing query parameter for search_patterns action. Provide text to find similar patterns.",
          );
        }

        // Generate embedding for the query text
        const queryEmbedding = await generateEmbedding(body.query);

        // Map source type filter to database value
        let sourceTypeFilter: string | null = null;
        if (body.sourceType === "internal") {
          sourceTypeFilter = "internal_top_performer";
        } else if (body.sourceType === "competitor") {
          sourceTypeFilter = "competitor";
        } else if (body.sourceType === "industry_research") {
          sourceTypeFilter = "industry_research";
        }

        const { data, error } = await supabase.rpc(
          "google_ads_match_patterns",
          {
            query_embedding: JSON.stringify(queryEmbedding),
            p_pattern_type: body.patternType || null,
            p_source_type: sourceTypeFilter,
            p_market: body.market || null,
            match_count: body.limit || 10,
          },
        );

        if (error) {
          console.error("Search patterns query error:", error);
          return errorResponse(
            "Failed to search patterns: " + error.message,
            500,
          );
        }

        return jsonResponse({
          query: body.query,
          filters: {
            patternType: body.patternType || "all",
            sourceType: body.sourceType || "all",
            market: body.market || "all",
          },
          patterns: (data || []).map((p: Record<string, unknown>) => ({
            id: p.id,
            type: p.pattern_type,
            text: p.pattern_text,
            source: p.source_type,
            sourceUrl: p.source_url,
            performance: {
              avgCtrIndex: p.avg_ctr_index,
              occurrenceCount: p.occurrence_count,
              confidenceScore: p.confidence_score,
            },
            similarity: ((p.similarity as number) || 0).toFixed(3),
          })),
          count: (data || []).length,
          analysisGuidance: {
            similarityScores: {
              high: ">0.85 - Very similar messaging, may already be using",
              medium: "0.7-0.85 - Related patterns, good inspiration",
              low: "<0.7 - Loosely related, different angle",
            },
            usage: [
              "Use high-similarity internal patterns as proven templates",
              "Adapt competitor patterns with high confidence scores",
              "Combine patterns from different types for unique messaging",
            ],
          },
        });
      }

      // Phase 5: Competitor gap analysis
      case "competitor_gaps": {
        // Find competitor patterns that don't have close internal matches
        const threshold = body.similarityThreshold || 0.85;

        const { data, error } = await supabase.rpc(
          "google_ads_find_pattern_gaps",
          {
            p_pattern_type: body.patternType || null,
            p_market: body.market || null,
            p_customer_id: body.customerId || null,
            p_similarity_threshold: threshold,
            p_limit: body.limit || 20,
          },
        );

        if (error) {
          console.error("Competitor gaps query error:", error);
          return errorResponse(
            "Failed to find competitor gaps: " + error.message,
            500,
          );
        }

        return jsonResponse({
          filters: {
            patternType: body.patternType || "all",
            market: body.market || "all",
            customerId: body.customerId || null,
            similarityThreshold: threshold,
          },
          gaps: (data || []).map((g: Record<string, unknown>) => ({
            id: g.id,
            type: g.pattern_type,
            text: g.pattern_text,
            sourceUrl: g.source_url,
            market: g.market,
            performance: {
              occurrenceCount: g.occurrence_count,
              confidenceScore: g.confidence_score,
            },
            closestInternal: g.closest_internal_text
              ? {
                  text: g.closest_internal_text,
                  similarity: ((g.closest_similarity as number) || 0).toFixed(
                    3,
                  ),
                }
              : null,
          })),
          count: (data || []).length,
          analysisGuidance: {
            interpretation: `These are competitor messaging patterns with no internal match above ${threshold} similarity`,
            prioritization: [
              "Higher occurrence_count = more competitors using this pattern",
              "Higher confidence_score = stronger pattern extraction",
              "Patterns with no closest_internal = completely novel messaging",
            ],
            actions: [
              "Create new headlines inspired by high-occurrence gaps",
              "Test one gap pattern per ad group to measure performance",
              "Focus on gaps in your underperforming pattern types first",
            ],
          },
        });
      }

      // Phase 6: Auction Insights - See who you're competing with
      case "auction_insights": {
        if (!body.customerId) {
          return errorResponse(
            "Missing customerId for auction_insights action",
          );
        }

        const excludeSelf = body.excludeSelf !== false; // Default true

        const { data, error } = await supabase.rpc(
          "google_ads_get_auction_insights",
          {
            p_customer_id: body.customerId,
            p_start_date: body.startDate || null,
            p_end_date: body.endDate || null,
            p_exclude_self: excludeSelf,
            p_limit: body.limit || 20,
          },
        );

        if (error) {
          console.error("Auction insights query error:", error);
          return errorResponse(
            "Failed to fetch auction insights: " + error.message,
            500,
          );
        }

        return jsonResponse({
          customerId: body.customerId,
          dateRange: {
            start: body.startDate || "last 30 days",
            end: body.endDate || "today",
          },
          excludeSelf,
          competitors: (data || []).map((c: Record<string, unknown>) => ({
            domain: c.display_domain,
            isYou: c.is_you,
            firstSeen: c.first_seen,
            lastSeen: c.last_seen,
            daysCompeting: c.days_competing,
            metrics: {
              impressionShare: formatPercent(c.avg_impression_share as number),
              overlapRate: formatPercent(c.avg_overlap_rate as number),
              positionAboveRate: formatPercent(
                c.avg_position_above_rate as number,
              ),
              topOfPageRate: formatPercent(c.avg_top_of_page_rate as number),
              absTopOfPageRate: formatPercent(
                c.avg_abs_top_of_page_rate as number,
              ),
              outrankingShare: formatPercent(c.avg_outranking_share as number),
            },
            trends: {
              impressionShare: c.impression_share_trend,
              overlap: c.overlap_trend,
              positionAbove: c.position_above_trend,
            },
          })),
          count: (data || []).length,
          analysisGuidance: {
            metricDefinitions: {
              impressionShare:
                "% of impressions you received vs total available",
              overlapRate:
                "How often this competitor appeared in the same auction as you",
              positionAboveRate:
                "How often this competitor's ad ranked above yours",
              outrankingShare:
                "% of time you outranked this competitor (higher rank OR appeared when they didn't)",
            },
            trendInterpretation: {
              up: "Increasing over the period (> +5%)",
              down: "Decreasing over the period (< -5%)",
              stable: "Relatively stable (within ±5%)",
            },
            actions: [
              "Monitor competitors with high overlap_rate - they're your direct competition",
              "High position_above_rate means you're often outbid - consider bid adjustments",
              "Increasing competitor impression_share may indicate they're investing more",
              "Use compare_competitors action for detailed head-to-head analysis",
            ],
          },
        });
      }

      // Phase 6: Head-to-head competitor comparison
      case "compare_competitors": {
        if (!body.customerId) {
          return errorResponse(
            "Missing customerId for compare_competitors action",
          );
        }
        if (!body.competitorDomain) {
          return errorResponse(
            "Missing competitorDomain for compare_competitors action. Provide the competitor's display domain (e.g., 'mer.eco')",
          );
        }

        const { data, error } = await supabase.rpc(
          "google_ads_compare_competitors",
          {
            p_customer_id: body.customerId,
            p_competitor_domain: body.competitorDomain,
            p_start_date: body.startDate || null,
            p_end_date: body.endDate || null,
          },
        );

        if (error) {
          console.error("Compare competitors query error:", error);
          return errorResponse(
            "Failed to compare competitors: " + error.message,
            500,
          );
        }

        return jsonResponse({
          customerId: body.customerId,
          competitorDomain: body.competitorDomain,
          dateRange: {
            start: body.startDate || "last 30 days",
            end: body.endDate || "today",
          },
          dailyComparison: (data || []).map((d: Record<string, unknown>) => ({
            date: d.date,
            yourMetrics: {
              impressionShare: formatPercent(d.your_impression_share as number),
              topOfPageRate: formatPercent(d.your_top_of_page_rate as number),
              absTopOfPageRate: formatPercent(
                d.your_abs_top_of_page_rate as number,
              ),
            },
            competitorMetrics: {
              impressionShare: formatPercent(
                d.competitor_impression_share as number,
              ),
              topOfPageRate: formatPercent(
                d.competitor_top_of_page_rate as number,
              ),
              absTopOfPageRate: formatPercent(
                d.competitor_abs_top_of_page_rate as number,
              ),
            },
            headToHead: {
              overlapRate: formatPercent(d.overlap_rate as number),
              positionAboveRate: formatPercent(d.position_above_rate as number),
              outrankingShare: formatPercent(d.outranking_share as number),
              impressionShareGap: formatPercentDiff(
                d.impression_share_gap as number,
              ),
              youWinning: d.you_winning,
            },
          })),
          count: (data || []).length,
          analysisGuidance: {
            youWinning:
              "TRUE when your outranking_share > 50% (you rank higher more often)",
            impressionShareGap:
              "Positive = you have more impression share; Negative = competitor has more",
            tactics: [
              "If competitor has higher abs_top_of_page_rate, they may have higher bids or better quality scores",
              "Consistent overlap_rate > 80% means you're always in the same auctions",
              "If you_winning fluctuates, analyze which days you performed better and why",
            ],
          },
        });
      }

      default:
        return errorResponse(
          "Invalid action. Use: accounts, campaigns, insights, keywords, compare, search_terms, ads, quality_scores, budget_analysis, ad_improvements, asset_analysis, pattern_library, search_patterns, competitor_gaps, auction_insights, or compare_competitors",
        );
    }
  } catch (error) {
    console.error("Unexpected error:", error);
    return errorResponse("Internal server error", 500);
  }
});

/**
 * Convert micros (millionths) to formatted currency string
 * @param micros - Value in micros (millionths)
 * @param currency - Currency code (NOK, SEK, EUR, etc.)
 */
function formatMicros(
  micros: number | null | undefined,
  currency = "NOK",
): string {
  const prefix = CURRENCY_FORMATS[currency] || currency;
  if (!micros) return `${prefix} 0.00`;
  const value = (micros / 1_000_000).toFixed(2);
  return prefix + " " + value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * Fetch account currency code by customer ID
 * Uses the existing RPC function and filters by customer ID
 */
async function getAccountCurrency(
  supabase: ReturnType<typeof createServiceClient>,
  customerId: string,
): Promise<string> {
  const { data } = await supabase.rpc("google_ads_get_accounts");
  const account = (data || []).find(
    (a: Record<string, unknown>) => a.customer_id === customerId,
  );
  return (account?.currency_code as string) || "NOK";
}

/**
 * Format a decimal (0-1) as a percentage string
 * @param value - Decimal value (e.g., 0.45 = 45%)
 */
function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined) return "N/A";
  return (value * 100).toFixed(1) + "%";
}

/**
 * Format a decimal difference as a percentage point difference
 * @param value - Decimal difference (e.g., 0.05 = +5.0pp, -0.03 = -3.0pp)
 */
function formatPercentDiff(value: number | null | undefined): string {
  if (value === null || value === undefined) return "N/A";
  const pp = (value * 100).toFixed(1);
  return (value >= 0 ? "+" : "") + pp + "pp";
}
