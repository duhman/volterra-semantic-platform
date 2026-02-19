/**
 * Cron Job: Google Ads Data Sync
 *
 * Fetches campaign and keyword metrics directly from Google Ads API
 * and upserts to pgvector. Triggered daily via pg_cron.
 *
 * Environment:
 * - GOOGLE_ADS_DEVELOPER_TOKEN: Google Ads API developer token
 * - GOOGLE_ADS_CLIENT_ID: OAuth client ID
 * - GOOGLE_ADS_CLIENT_SECRET: OAuth client secret
 * - GOOGLE_ADS_REFRESH_TOKEN: OAuth refresh token
 * - GOOGLE_ADS_LOGIN_CUSTOMER_ID: Manager account ID (no dashes)
 * - GOOGLE_ADS_CUSTOMER_IDS: Comma-separated customer IDs to sync
 * - SUPABASE_URL: Auto-injected
 * - SUPABASE_SERVICE_ROLE_KEY: Auto-injected
 * - CRON_SHARED_SECRET: Shared token for pg_cron (sent as X-Cron-Token)
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Google Ads API configuration
// Note: v22 required for full asset-level metrics via ad_group_ad_asset_view
// See: https://developers.google.com/google-ads/api/docs/release-notes
const GOOGLE_ADS_API_VERSION = "v22";
const GOOGLE_ADS_BASE_URL = `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}`;

// Minimum date for asset-level metrics (June 5, 2025)
// See: https://support.google.com/google-ads/answer/9564897
const ASSET_METRICS_MIN_DATE = "2025-06-05";

interface CampaignMetric {
  campaignId: string;
  campaignName: string;
  status: string;
  type: string;
  budgetMicros: number;
  date: string;
  impressions: number;
  clicks: number;
  costMicros: number;
  conversions: number;
  conversionValue: number;
}

interface KeywordMetric {
  keywordId: string;
  keywordText: string;
  matchType: string;
  campaignId: string;
  adGroupId: string;
  adGroupName: string;
  date: string;
  impressions: number;
  clicks: number;
  costMicros: number;
  conversions: number;
  conversionValue: number;
}

interface SearchTermMetric {
  searchTerm: string;
  queryMatchType: string;
  campaignId: string;
  adGroupId: string;
  keywordId: string;
  date: string;
  impressions: number;
  clicks: number;
  costMicros: number;
  conversions: number;
  conversionValue: number;
}

// Phase 2: Ad Groups
interface AdGroupData {
  adGroupId: string;
  campaignId: string;
  name: string;
  status: string;
}

// Phase 2: RSA Ads with headlines/descriptions
interface AdData {
  adId: string;
  adGroupId: string;
  adType: string;
  status: string;
  adStrength: string;
  headlines: Array<{ text: string; pinnedField?: string }>;
  descriptions: Array<{ text: string; pinnedField?: string }>;
  finalUrls: string[];
}

// Phase 2: Ad Metrics
interface AdMetric {
  adId: string;
  adGroupId: string;
  date: string;
  impressions: number;
  clicks: number;
  costMicros: number;
  conversions: number;
  conversionValue: number;
}

// Phase 2: Extended Keyword with Quality Score
interface KeywordWithQualityScore extends KeywordMetric {
  qualityScore: number | null;
  creativeQualityScore: string | null;
  postClickQualityScore: string | null;
  searchPredictedCtr: string | null;
}

// Phase 3: Asset-level metrics (headlines/descriptions)
interface AssetMetric {
  customerId: string;
  campaignId: string;
  adGroupId: string;
  adId: string;
  assetId: string;
  fieldType: "HEADLINE" | "DESCRIPTION";
  assetText: string;
  pinnedPosition: number | null;
  date: string;
  impressions: number;
  clicks: number;
  costMicros: number;
  conversions: number;
  conversionValue: number;
}

// Phase 4: Auction Insights (competitive metrics)
interface AuctionInsightMetric {
  displayDomain: string;
  isYou: boolean;
  campaignId: string;
  date: string;
  impressionShare: number | null;
  overlapRate: number | null;
  positionAboveRate: number | null;
  topOfPageRate: number | null;
  absTopOfPageRate: number | null;
  outrankingShare: number | null;
}

// Get OAuth access token using refresh token
async function getAccessToken(): Promise<string> {
  const clientId = Deno.env.get("GOOGLE_ADS_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_ADS_CLIENT_SECRET");
  const refreshToken = Deno.env.get("GOOGLE_ADS_REFRESH_TOKEN");

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Missing OAuth credentials");
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`OAuth token refresh failed: ${error}`);
  }

  const data = await response.json();
  return data.access_token;
}

// Execute GAQL query against Google Ads API
// Uses 'searchStream' endpoint and parses the JSON array response
async function executeGaqlQuery(
  accessToken: string,
  customerId: string,
  query: string,
): Promise<unknown[]> {
  const developerToken = Deno.env.get("GOOGLE_ADS_DEVELOPER_TOKEN");
  const loginCustomerId = Deno.env.get("GOOGLE_ADS_LOGIN_CUSTOMER_ID");

  if (!developerToken) {
    throw new Error("Missing GOOGLE_ADS_DEVELOPER_TOKEN");
  }

  // Use searchStream endpoint - it returns a JSON array of batches
  const url = `${GOOGLE_ADS_BASE_URL}/customers/${customerId}/googleAds:searchStream`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "developer-token": developerToken,
    "Content-Type": "application/json",
  };

  if (loginCustomerId) {
    headers["login-customer-id"] = loginCustomerId;
  }

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`GAQL query failed (${response.status}): ${error}`);
  }

  // searchStream returns a JSON array where each element is a batch with { results: [...] }
  // The response is a proper JSON array, not NDJSON
  const data = await response.json();

  const allResults: unknown[] = [];

  // data is an array of batches
  if (Array.isArray(data)) {
    for (const batch of data) {
      if (batch.results && Array.isArray(batch.results)) {
        allResults.push(...batch.results);
      }
    }
  }

  return allResults;
}

// Fetch account info
async function fetchAccountInfo(
  accessToken: string,
  customerId: string,
): Promise<{ name: string; currency: string; timezone: string } | null> {
  const query = `
    SELECT
      customer.id,
      customer.descriptive_name,
      customer.currency_code,
      customer.time_zone
    FROM customer
    LIMIT 1
  `;

  try {
    const results = await executeGaqlQuery(accessToken, customerId, query);
    if (results.length > 0) {
      const row = results[0] as {
        customer?: {
          descriptiveName?: string;
          currencyCode?: string;
          timeZone?: string;
        };
      };
      return {
        name: row.customer?.descriptiveName || `Account ${customerId}`,
        currency: row.customer?.currencyCode || "NOK",
        timezone: row.customer?.timeZone || "Europe/Oslo",
      };
    }
  } catch (err) {
    console.error(`Failed to fetch account info: ${err}`);
  }
  return null;
}

// Fetch campaign metrics
async function fetchCampaignMetrics(
  accessToken: string,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<CampaignMetric[]> {
  const query = `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,
      campaign.advertising_channel_type,
      campaign_budget.amount_micros,
      segments.date,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM campaign
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      AND campaign.status != 'REMOVED'
    ORDER BY segments.date DESC
  `;

  const results = await executeGaqlQuery(accessToken, customerId, query);

  return results.map((row: unknown) => {
    const r = row as {
      campaign?: {
        id?: string;
        name?: string;
        status?: string;
        advertisingChannelType?: string;
      };
      campaignBudget?: { amountMicros?: string };
      segments?: { date?: string };
      metrics?: {
        impressions?: string;
        clicks?: string;
        costMicros?: string;
        conversions?: number;
        conversionsValue?: number;
      };
    };

    return {
      campaignId: r.campaign?.id || "",
      campaignName: r.campaign?.name || "",
      status: r.campaign?.status || "",
      type: r.campaign?.advertisingChannelType || "",
      budgetMicros: parseInt(r.campaignBudget?.amountMicros || "0"),
      date: r.segments?.date || startDate,
      impressions: parseInt(r.metrics?.impressions || "0"),
      clicks: parseInt(r.metrics?.clicks || "0"),
      costMicros: parseInt(r.metrics?.costMicros || "0"),
      conversions: r.metrics?.conversions || 0,
      conversionValue: r.metrics?.conversionsValue || 0,
    };
  });
}

// Fetch keyword metrics
async function fetchKeywordMetrics(
  accessToken: string,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<KeywordMetric[]> {
  const query = `
    SELECT
      ad_group_criterion.criterion_id,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      campaign.id,
      ad_group.id,
      ad_group.name,
      segments.date,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM keyword_view
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    ORDER BY metrics.impressions DESC
  `;

  const results = await executeGaqlQuery(accessToken, customerId, query);

  return results.map((row: unknown) => {
    const r = row as {
      adGroupCriterion?: {
        criterionId?: string;
        keyword?: { text?: string; matchType?: string };
      };
      campaign?: { id?: string };
      adGroup?: { id?: string; name?: string };
      segments?: { date?: string };
      metrics?: {
        impressions?: string;
        clicks?: string;
        costMicros?: string;
        conversions?: number;
        conversionsValue?: number;
      };
    };

    return {
      keywordId: r.adGroupCriterion?.criterionId || "",
      keywordText: r.adGroupCriterion?.keyword?.text || "",
      matchType: r.adGroupCriterion?.keyword?.matchType || "",
      campaignId: r.campaign?.id || "",
      adGroupId: r.adGroup?.id || "",
      adGroupName: r.adGroup?.name || "",
      date: r.segments?.date || startDate,
      impressions: parseInt(r.metrics?.impressions || "0"),
      clicks: parseInt(r.metrics?.clicks || "0"),
      costMicros: parseInt(r.metrics?.costMicros || "0"),
      conversions: r.metrics?.conversions || 0,
      conversionValue: r.metrics?.conversionsValue || 0,
    };
  });
}

// Phase 2: Fetch ad groups
async function fetchAdGroups(
  accessToken: string,
  customerId: string,
): Promise<AdGroupData[]> {
  const query = `
    SELECT
      ad_group.id,
      ad_group.name,
      ad_group.status,
      campaign.id
    FROM ad_group
    WHERE ad_group.status != 'REMOVED'
  `;

  const results = await executeGaqlQuery(accessToken, customerId, query);

  return results.map((row: unknown) => {
    const r = row as {
      adGroup?: { id?: string; name?: string; status?: string };
      campaign?: { id?: string };
    };

    return {
      adGroupId: r.adGroup?.id || "",
      campaignId: r.campaign?.id || "",
      name: r.adGroup?.name || "",
      status: r.adGroup?.status || "",
    };
  });
}

// Phase 2: Fetch RSA ads with headlines, descriptions, ad strength
async function fetchAdData(
  accessToken: string,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<{ ads: AdData[]; metrics: AdMetric[] }> {
  const query = `
    SELECT
      ad_group_ad.ad.id,
      ad_group_ad.ad.type,
      ad_group_ad.ad.responsive_search_ad.headlines,
      ad_group_ad.ad.responsive_search_ad.descriptions,
      ad_group_ad.ad.final_urls,
      ad_group_ad.ad_strength,
      ad_group_ad.status,
      ad_group.id,
      segments.date,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM ad_group_ad
    WHERE ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD'
      AND ad_group_ad.status != 'REMOVED'
      AND segments.date BETWEEN '${startDate}' AND '${endDate}'
    ORDER BY metrics.impressions DESC
  `;

  const results = await executeGaqlQuery(accessToken, customerId, query);

  const adsMap = new Map<string, AdData>();
  const metrics: AdMetric[] = [];

  for (const row of results) {
    const r = row as {
      adGroupAd?: {
        ad?: {
          id?: string;
          type?: string;
          responsiveSearchAd?: {
            headlines?: Array<{ text?: string; pinnedField?: string }>;
            descriptions?: Array<{ text?: string; pinnedField?: string }>;
          };
          finalUrls?: string[];
        };
        adStrength?: string;
        status?: string;
      };
      adGroup?: { id?: string };
      segments?: { date?: string };
      metrics?: {
        impressions?: string;
        clicks?: string;
        costMicros?: string;
        conversions?: number;
        conversionsValue?: number;
      };
    };

    const adId = r.adGroupAd?.ad?.id || "";
    const adGroupId = r.adGroup?.id || "";

    // Build ad data (deduplicated by ad ID)
    if (adId && !adsMap.has(adId)) {
      const headlines = (
        r.adGroupAd?.ad?.responsiveSearchAd?.headlines || []
      ).map((h) => ({ text: h.text || "", pinnedField: h.pinnedField }));
      const descriptions = (
        r.adGroupAd?.ad?.responsiveSearchAd?.descriptions || []
      ).map((d) => ({ text: d.text || "", pinnedField: d.pinnedField }));

      adsMap.set(adId, {
        adId,
        adGroupId,
        adType: r.adGroupAd?.ad?.type || "RESPONSIVE_SEARCH_AD",
        status: r.adGroupAd?.status || "",
        adStrength: r.adGroupAd?.adStrength || "UNKNOWN",
        headlines,
        descriptions,
        finalUrls: r.adGroupAd?.ad?.finalUrls || [],
      });
    }

    // Add daily metrics
    metrics.push({
      adId,
      adGroupId,
      date: r.segments?.date || startDate,
      impressions: parseInt(r.metrics?.impressions || "0"),
      clicks: parseInt(r.metrics?.clicks || "0"),
      costMicros: parseInt(r.metrics?.costMicros || "0"),
      conversions: r.metrics?.conversions || 0,
      conversionValue: r.metrics?.conversionsValue || 0,
    });
  }

  return { ads: Array.from(adsMap.values()), metrics };
}

// Phase 2: Fetch keywords with Quality Score
async function fetchKeywordsWithQualityScore(
  accessToken: string,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<KeywordWithQualityScore[]> {
  const query = `
    SELECT
      ad_group_criterion.criterion_id,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      ad_group_criterion.quality_info.quality_score,
      ad_group_criterion.quality_info.creative_quality_score,
      ad_group_criterion.quality_info.post_click_quality_score,
      ad_group_criterion.quality_info.search_predicted_ctr,
      campaign.id,
      ad_group.id,
      ad_group.name,
      segments.date,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM keyword_view
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    ORDER BY metrics.impressions DESC
  `;

  const results = await executeGaqlQuery(accessToken, customerId, query);

  return results.map((row: unknown) => {
    const r = row as {
      adGroupCriterion?: {
        criterionId?: string;
        keyword?: { text?: string; matchType?: string };
        qualityInfo?: {
          qualityScore?: number;
          creativeQualityScore?: string;
          postClickQualityScore?: string;
          searchPredictedCtr?: string;
        };
      };
      campaign?: { id?: string };
      adGroup?: { id?: string; name?: string };
      segments?: { date?: string };
      metrics?: {
        impressions?: string;
        clicks?: string;
        costMicros?: string;
        conversions?: number;
        conversionsValue?: number;
      };
    };

    return {
      keywordId: r.adGroupCriterion?.criterionId || "",
      keywordText: r.adGroupCriterion?.keyword?.text || "",
      matchType: r.adGroupCriterion?.keyword?.matchType || "",
      campaignId: r.campaign?.id || "",
      adGroupId: r.adGroup?.id || "",
      adGroupName: r.adGroup?.name || "",
      date: r.segments?.date || startDate,
      impressions: parseInt(r.metrics?.impressions || "0"),
      clicks: parseInt(r.metrics?.clicks || "0"),
      costMicros: parseInt(r.metrics?.costMicros || "0"),
      conversions: r.metrics?.conversions || 0,
      conversionValue: r.metrics?.conversionsValue || 0,
      qualityScore: r.adGroupCriterion?.qualityInfo?.qualityScore ?? null,
      creativeQualityScore:
        r.adGroupCriterion?.qualityInfo?.creativeQualityScore ?? null,
      postClickQualityScore:
        r.adGroupCriterion?.qualityInfo?.postClickQualityScore ?? null,
      searchPredictedCtr:
        r.adGroupCriterion?.qualityInfo?.searchPredictedCtr ?? null,
    };
  });
}

// Fetch search terms (actual queries that triggered ads)
async function fetchSearchTermMetrics(
  accessToken: string,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<SearchTermMetric[]> {
  const query = `
    SELECT
      search_term_view.search_term,
      segments.search_term_match_type,
      campaign.id,
      ad_group.id,
      segments.keyword.info.text,
      segments.date,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM search_term_view
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      AND metrics.impressions > 0
    ORDER BY metrics.impressions DESC
    LIMIT 5000
  `;

  const results = await executeGaqlQuery(accessToken, customerId, query);

  return results.map((row: unknown) => {
    const r = row as {
      searchTermView?: { searchTerm?: string };
      campaign?: { id?: string };
      adGroup?: { id?: string };
      segments?: {
        searchTermMatchType?: string;
        date?: string;
        keyword?: { info?: { text?: string } };
      };
      metrics?: {
        impressions?: string;
        clicks?: string;
        costMicros?: string;
        conversions?: number;
        conversionsValue?: number;
      };
    };

    return {
      searchTerm: r.searchTermView?.searchTerm || "",
      queryMatchType: r.segments?.searchTermMatchType || "",
      campaignId: r.campaign?.id || "",
      adGroupId: r.adGroup?.id || "",
      keywordId: r.segments?.keyword?.info?.text || "", // Using keyword text as ID for now
      date: r.segments?.date || startDate,
      impressions: parseInt(r.metrics?.impressions || "0"),
      clicks: parseInt(r.metrics?.clicks || "0"),
      costMicros: parseInt(r.metrics?.costMicros || "0"),
      conversions: r.metrics?.conversions || 0,
      conversionValue: r.metrics?.conversionsValue || 0,
    };
  });
}

// Phase 3: Fetch asset-level metrics from ad_group_ad_asset_view
// Only available for dates >= 2025-06-05
async function fetchAssetMetrics(
  accessToken: string,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<AssetMetric[]> {
  // Ensure we only query dates where asset metrics are available
  const effectiveStartDate =
    startDate < ASSET_METRICS_MIN_DATE ? ASSET_METRICS_MIN_DATE : startDate;

  if (effectiveStartDate > endDate) {
    console.log(
      `  Skipping asset metrics: date range ${startDate}-${endDate} is before ${ASSET_METRICS_MIN_DATE}`,
    );
    return [];
  }

  const query = `
    SELECT
      customer.id,
      campaign.id,
      ad_group.id,
      ad_group_ad.ad.id,
      ad_group_ad_asset_view.asset,
      ad_group_ad_asset_view.field_type,
      asset.text_asset.text,
      ad_group_ad_asset_view.pinned_field,
      segments.date,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM ad_group_ad_asset_view
    WHERE segments.date BETWEEN '${effectiveStartDate}' AND '${endDate}'
      AND ad_group_ad_asset_view.field_type IN ('HEADLINE', 'DESCRIPTION')
      AND campaign.status = 'ENABLED'
      AND metrics.impressions > 0
    ORDER BY metrics.impressions DESC
    LIMIT 5000
  `;

  try {
    const results = await executeGaqlQuery(accessToken, customerId, query);

    return results.map((row: unknown) => {
      const r = row as {
        customer?: { id?: string };
        campaign?: { id?: string };
        adGroup?: { id?: string };
        adGroupAd?: { ad?: { id?: string } };
        adGroupAdAssetView?: {
          asset?: string;
          fieldType?: string;
          pinnedField?: string;
        };
        asset?: { textAsset?: { text?: string } };
        segments?: { date?: string };
        metrics?: {
          impressions?: string;
          clicks?: string;
          costMicros?: string;
          conversions?: number;
          conversionsValue?: number;
        };
      };

      // Extract asset ID from resource name (e.g., "customers/123/assets/456" -> "456")
      const assetResourceName = r.adGroupAdAssetView?.asset || "";
      const assetId = assetResourceName.split("/").pop() || "";

      // Parse pinned position from pinned field (e.g., "HEADLINE_1" -> 1)
      const pinnedField = r.adGroupAdAssetView?.pinnedField;
      let pinnedPosition: number | null = null;
      if (pinnedField) {
        const match = pinnedField.match(/(\d+)$/);
        if (match) pinnedPosition = parseInt(match[1]);
      }

      return {
        customerId: r.customer?.id || customerId,
        campaignId: r.campaign?.id || "",
        adGroupId: r.adGroup?.id || "",
        adId: r.adGroupAd?.ad?.id || "",
        assetId,
        fieldType: (r.adGroupAdAssetView?.fieldType || "HEADLINE") as
          | "HEADLINE"
          | "DESCRIPTION",
        assetText: r.asset?.textAsset?.text || "",
        pinnedPosition,
        date: r.segments?.date || effectiveStartDate,
        impressions: parseInt(r.metrics?.impressions || "0"),
        clicks: parseInt(r.metrics?.clicks || "0"),
        costMicros: parseInt(r.metrics?.costMicros || "0"),
        conversions: r.metrics?.conversions || 0,
        conversionValue: r.metrics?.conversionsValue || 0,
      };
    });
  } catch (err) {
    console.error(`  Error fetching asset metrics:`, err);
    return [];
  }
}

// Phase 4: Fetch auction insights (competitive metrics)
async function fetchAuctionInsights(
  accessToken: string,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<AuctionInsightMetric[]> {
  // Note: campaign_auction_insights provides competitor data at campaign level
  const query = `
    SELECT
      auction_insights.display_domain,
      campaign.id,
      segments.date,
      metrics.auction_insight_search_impression_share,
      metrics.auction_insight_search_overlap_rate,
      metrics.auction_insight_search_position_above_rate,
      metrics.auction_insight_search_top_impression_percentage,
      metrics.auction_insight_search_absolute_top_impression_percentage,
      metrics.auction_insight_search_outranking_share
    FROM campaign_auction_insights
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      AND campaign.status = 'ENABLED'
    ORDER BY metrics.auction_insight_search_impression_share DESC
    LIMIT 5000
  `;

  try {
    const results = await executeGaqlQuery(accessToken, customerId, query);

    return results.map((row: unknown) => {
      const r = row as {
        auctionInsights?: { displayDomain?: string };
        campaign?: { id?: string };
        segments?: { date?: string };
        metrics?: {
          auctionInsightSearchImpressionShare?: number;
          auctionInsightSearchOverlapRate?: number;
          auctionInsightSearchPositionAboveRate?: number;
          auctionInsightSearchTopImpressionPercentage?: number;
          auctionInsightSearchAbsoluteTopImpressionPercentage?: number;
          auctionInsightSearchOutrankingShare?: number;
        };
      };

      const displayDomain = r.auctionInsights?.displayDomain || "";
      // "You" row is identified by empty display_domain or specific marker
      const isYou =
        displayDomain === "" ||
        displayDomain.toLowerCase() === "you" ||
        displayDomain.includes("(you)");

      return {
        displayDomain: isYou ? "(You)" : displayDomain,
        isYou,
        campaignId: r.campaign?.id || "",
        date: r.segments?.date || startDate,
        impressionShare: r.metrics?.auctionInsightSearchImpressionShare ?? null,
        overlapRate: r.metrics?.auctionInsightSearchOverlapRate ?? null,
        positionAboveRate:
          r.metrics?.auctionInsightSearchPositionAboveRate ?? null,
        topOfPageRate:
          r.metrics?.auctionInsightSearchTopImpressionPercentage ?? null,
        absTopOfPageRate:
          r.metrics?.auctionInsightSearchAbsoluteTopImpressionPercentage ??
          null,
        outrankingShare: r.metrics?.auctionInsightSearchOutrankingShare ?? null,
      };
    });
  } catch (err) {
    console.error(`  Error fetching auction insights:`, err);
    return [];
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
  // Verify internal call
  // Prefer a shared cron token to avoid storing service role key in the database.
  const authHeader = req.headers.get("Authorization") || "";
  const cronTokenHeader = req.headers.get("X-Cron-Token") || "";
  const cronSecret = Deno.env.get("CRON_SHARED_SECRET") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

  const hasCronAuth = cronSecret && cronTokenHeader === cronSecret;
  const hasServiceAuth = serviceKey && authHeader.includes(serviceKey);

  if (!hasCronAuth && !hasServiceAuth) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Check required env vars
  const requiredVars = [
    "GOOGLE_ADS_DEVELOPER_TOKEN",
    "GOOGLE_ADS_CLIENT_ID",
    "GOOGLE_ADS_CLIENT_SECRET",
    "GOOGLE_ADS_REFRESH_TOKEN",
    "GOOGLE_ADS_CUSTOMER_IDS",
  ];

  for (const v of requiredVars) {
    if (!Deno.env.get(v)) {
      return new Response(JSON.stringify({ error: `${v} not configured` }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  try {
    // Parse parameters from request body
    let days = 7;
    let skipKeywords = false;
    let skipSearchTerms = false;
    let skipAds = false; // Phase 2: Skip ad groups, ads, ad metrics
    let syncQualityScores = true; // Phase 2: Sync Quality Score with keywords
    let syncAssets = true; // Phase 3: Sync asset-level metrics (headlines/descriptions)
    let syncAuctionInsights = true; // Phase 4: Sync auction insights (competitive metrics)
    let debug = false;

    try {
      const body = await req.json();
      days = body.days || 7;
      skipKeywords = body.skipKeywords || false;
      skipSearchTerms = body.skipSearchTerms || false;
      skipAds = body.skipAds || false;
      syncQualityScores = body.syncQualityScores !== false; // Default true
      syncAssets = body.syncAssets !== false; // Default true
      syncAuctionInsights = body.syncAuctionInsights !== false; // Default true
      debug = body.debug || false;
    } catch {
      // No body, use defaults
    }

    // Debug mode: return environment info and test OAuth
    if (debug) {
      const customerIds =
        Deno.env.get("GOOGLE_ADS_CUSTOMER_IDS")?.split(",") || [];

      // Test OAuth token refresh
      let oauthStatus = "not_tested";
      let oauthError = null;
      let accountTestResult = null;

      try {
        const accessToken = await getAccessToken();
        oauthStatus = accessToken ? "success" : "no_token";

        // Test account fetch with searchStream endpoint
        if (accessToken && customerIds.length > 0) {
          const cid = customerIds[0].trim();
          try {
            // Direct API call to debug using searchStream
            const developerToken = Deno.env.get("GOOGLE_ADS_DEVELOPER_TOKEN");
            const loginCustomerId = Deno.env.get(
              "GOOGLE_ADS_LOGIN_CUSTOMER_ID",
            );
            const url = `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${cid}/googleAds:searchStream`;

            const headers: Record<string, string> = {
              Authorization: `Bearer ${accessToken}`,
              "developer-token": developerToken!,
              "Content-Type": "application/json",
            };
            if (loginCustomerId) {
              headers["login-customer-id"] = loginCustomerId;
            }

            const response = await fetch(url, {
              method: "POST",
              headers,
              body: JSON.stringify({
                query:
                  "SELECT customer.id, customer.descriptive_name FROM customer LIMIT 1",
              }),
            });

            const responseText = await response.text();
            accountTestResult = {
              httpStatus: response.status,
              responsePreview: responseText.substring(0, 500),
              customerId: cid,
              loginCustomerId: loginCustomerId || "(not set)",
            };
          } catch (e) {
            accountTestResult = { success: false, error: String(e) };
          }
        }
      } catch (e) {
        oauthStatus = "error";
        oauthError = String(e);
      }

      return new Response(
        JSON.stringify({
          debug: true,
          envCheck: {
            hasDevToken: !!Deno.env.get("GOOGLE_ADS_DEVELOPER_TOKEN"),
            hasClientId: !!Deno.env.get("GOOGLE_ADS_CLIENT_ID"),
            hasClientSecret: !!Deno.env.get("GOOGLE_ADS_CLIENT_SECRET"),
            hasRefreshToken: !!Deno.env.get("GOOGLE_ADS_REFRESH_TOKEN"),
            hasLoginCustomerId: !!Deno.env.get("GOOGLE_ADS_LOGIN_CUSTOMER_ID"),
            customerIdCount: customerIds.length,
            customerIds: customerIds.map(
              (id) => id.trim().substring(0, 4) + "...",
            ),
          },
          oauthStatus,
          oauthError,
          accountTestResult,
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    }

    // Calculate date range
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    const startDateStr = startDate.toISOString().split("T")[0];
    const endDateStr = endDate.toISOString().split("T")[0];

    console.log(
      `Syncing Google Ads data: ${startDateStr} to ${endDateStr} (${days} days)`,
    );

    // Get OAuth access token
    const accessToken = await getAccessToken();

    // Set up Supabase client
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const customerIds =
      Deno.env.get("GOOGLE_ADS_CUSTOMER_IDS")?.split(",") || [];

    console.log(
      `Customer IDs to process: ${customerIds.length > 0 ? customerIds.join(", ") : "(none)"}`,
    );

    if (customerIds.length === 0) {
      return new Response(
        JSON.stringify({ error: "No GOOGLE_ADS_CUSTOMER_IDS configured" }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }

    let totalAccounts = 0;
    let totalCampaigns = 0;
    let totalMetrics = 0;
    let totalKeywords = 0;
    let totalKeywordMetrics = 0;
    let totalSearchTerms = 0;
    // Phase 2 counters
    let totalAdGroups = 0;
    let totalAds = 0;
    let totalAdMetrics = 0;
    let totalBudgetUtilization = 0;
    // Phase 3 counters
    let totalAssetMetrics = 0;
    // Phase 4 counters
    let totalAuctionInsights = 0;
    let totalAuctionInsightMetrics = 0;

    for (const customerId of customerIds) {
      const cid = customerId.trim();
      console.log(`Processing customer ${cid}...`);

      try {
        // 1. Fetch and upsert account
        const accountInfo = await fetchAccountInfo(accessToken, cid);
        if (!accountInfo) {
          console.error(`Failed to fetch account info for ${cid}`);
          continue;
        }

        const accountId = (await rpcCall(
          supabase,
          "google_ads_upsert_account",
          {
            p_customer_id: cid,
            p_descriptive_name: accountInfo.name,
            p_currency_code: accountInfo.currency,
            p_time_zone: accountInfo.timezone,
          },
        )) as number;

        console.log(`  Account: ${accountInfo.name} (ID: ${accountId})`);
        totalAccounts++;

        // 2. Fetch campaign metrics
        const campaignMetrics = await fetchCampaignMetrics(
          accessToken,
          cid,
          startDateStr,
          endDateStr,
        );
        console.log(`  Found ${campaignMetrics.length} campaign metric rows`);

        // Group by campaign
        const campaignMap = new Map<
          string,
          { info: CampaignMetric; internalId?: number }
        >();
        for (const m of campaignMetrics) {
          if (!campaignMap.has(m.campaignId)) {
            campaignMap.set(m.campaignId, { info: m });
          }
        }

        // Upsert campaigns
        for (const [campaignId, data] of campaignMap) {
          const internalId = (await rpcCall(
            supabase,
            "google_ads_upsert_campaign",
            {
              p_campaign_id: campaignId,
              p_account_id: accountId,
              p_name: data.info.campaignName,
              p_status: data.info.status,
              p_type: data.info.type,
              p_budget_amount_micros: data.info.budgetMicros,
            },
          )) as number;
          data.internalId = internalId;
          totalCampaigns++;
        }

        // Upsert campaign metrics
        for (const m of campaignMetrics) {
          const campaignData = campaignMap.get(m.campaignId);
          if (!campaignData?.internalId) continue;

          await rpcCall(supabase, "google_ads_upsert_metric", {
            p_campaign_id: campaignData.internalId,
            p_date: m.date,
            p_impressions: m.impressions,
            p_clicks: m.clicks,
            p_cost_micros: m.costMicros,
            p_conversions: m.conversions,
            p_conversion_value: m.conversionValue,
          });
          totalMetrics++;
        }

        console.log(
          `  Synced ${campaignMap.size} campaigns, ${campaignMetrics.length} metrics`,
        );

        // 2b. Calculate and upsert budget utilization from campaign metrics
        // Group campaign metrics by campaign and date to calculate daily utilization
        const budgetUtilByDay = new Map<
          string,
          {
            campaignId: number;
            date: string;
            budgetMicros: number;
            spendMicros: number;
          }
        >();
        for (const m of campaignMetrics) {
          const campaignData = campaignMap.get(m.campaignId);
          if (!campaignData?.internalId) continue;

          const key = `${campaignData.internalId}-${m.date}`;
          const existing = budgetUtilByDay.get(key);
          if (existing) {
            existing.spendMicros += m.costMicros;
          } else {
            budgetUtilByDay.set(key, {
              campaignId: campaignData.internalId,
              date: m.date,
              budgetMicros: m.budgetMicros, // Daily budget
              spendMicros: m.costMicros,
            });
          }
        }

        // Upsert budget utilization records
        for (const util of budgetUtilByDay.values()) {
          try {
            await rpcCall(supabase, "google_ads_upsert_budget_utilization", {
              p_campaign_id: util.campaignId,
              p_date: util.date,
              p_budget_amount_micros: util.budgetMicros,
              p_spend_micros: util.spendMicros,
            });
            totalBudgetUtilization++;
          } catch {
            // Budget utilization function might not exist yet
          }
        }
        console.log(
          `  Synced ${budgetUtilByDay.size} budget utilization records`,
        );

        // 3. Phase 2: Fetch and upsert ad groups, ads, ad metrics (optional)
        if (!skipAds) {
          try {
            // 3a. Fetch ad groups
            const adGroups = await fetchAdGroups(accessToken, cid);
            console.log(`  Found ${adGroups.length} ad groups`);

            // Build ad group map with internal IDs
            const adGroupMap = new Map<
              string,
              { data: AdGroupData; internalId?: number }
            >();
            for (const ag of adGroups) {
              adGroupMap.set(ag.adGroupId, { data: ag });
            }

            // Upsert ad groups
            for (const [adGroupId, entry] of adGroupMap) {
              const internalCampaignId = campaignMap.get(
                entry.data.campaignId,
              )?.internalId;
              if (!internalCampaignId) continue;

              try {
                const internalId = (await rpcCall(
                  supabase,
                  "google_ads_upsert_ad_group",
                  {
                    p_ad_group_id: adGroupId,
                    p_campaign_id: internalCampaignId,
                    p_name: entry.data.name,
                    p_status: entry.data.status,
                  },
                )) as number;
                entry.internalId = internalId;
                totalAdGroups++;
              } catch {
                // Ad group function might not exist
              }
            }

            // 3b. Fetch ads with metrics
            const { ads, metrics: adMetricsList } = await fetchAdData(
              accessToken,
              cid,
              startDateStr,
              endDateStr,
            );
            console.log(
              `  Found ${ads.length} RSA ads, ${adMetricsList.length} ad metric rows`,
            );

            // Build ad map with internal IDs
            const adMap = new Map<
              string,
              { data: AdData; internalId?: number }
            >();
            for (const ad of ads) {
              adMap.set(ad.adId, { data: ad });
            }

            // Upsert ads
            for (const [adId, entry] of adMap) {
              const adGroupEntry = adGroupMap.get(entry.data.adGroupId);
              if (!adGroupEntry?.internalId) continue;

              try {
                const internalId = (await rpcCall(
                  supabase,
                  "google_ads_upsert_ad",
                  {
                    p_ad_id: adId,
                    p_ad_group_id: adGroupEntry.internalId,
                    p_ad_type: entry.data.adType,
                    p_status: entry.data.status,
                    p_ad_strength: entry.data.adStrength,
                    p_headlines: entry.data.headlines,
                    p_descriptions: entry.data.descriptions,
                    p_final_urls: entry.data.finalUrls,
                  },
                )) as number;
                entry.internalId = internalId;
                totalAds++;
              } catch {
                // Ad function might not exist
              }
            }

            // 3c. Upsert ad metrics
            for (const m of adMetricsList) {
              const adEntry = adMap.get(m.adId);
              if (!adEntry?.internalId) continue;

              try {
                await rpcCall(supabase, "google_ads_upsert_ad_metric", {
                  p_ad_id: adEntry.internalId,
                  p_date: m.date,
                  p_impressions: m.impressions,
                  p_clicks: m.clicks,
                  p_cost_micros: m.costMicros,
                  p_conversions: m.conversions,
                  p_conversion_value: m.conversionValue,
                });
                totalAdMetrics++;
              } catch {
                // Ad metric function might not exist
              }
            }

            console.log(
              `  Synced ${totalAdGroups} ad groups, ${totalAds} ads, ${totalAdMetrics} ad metrics`,
            );

            // 3d. Phase 3: Fetch and upsert asset-level metrics (optional)
            if (syncAssets) {
              const assetMetrics = await fetchAssetMetrics(
                accessToken,
                cid,
                startDateStr,
                endDateStr,
              );
              console.log(`  Found ${assetMetrics.length} asset metric rows`);

              // Upsert asset metrics using the maps we already built
              for (const am of assetMetrics) {
                // Find internal IDs from maps
                const campaignData = campaignMap.get(am.campaignId);
                if (!campaignData?.internalId) continue;

                const adGroupEntry = adGroupMap.get(am.adGroupId);
                if (!adGroupEntry?.internalId) continue;

                const adEntry = adMap.get(am.adId);
                if (!adEntry?.internalId) continue;

                try {
                  await rpcCall(supabase, "google_ads_upsert_asset_metric", {
                    p_customer_id: am.customerId,
                    p_campaign_id: campaignData.internalId,
                    p_ad_group_id: adGroupEntry.internalId,
                    p_ad_id: adEntry.internalId,
                    p_asset_id: am.assetId,
                    p_field_type: am.fieldType,
                    p_asset_text: am.assetText,
                    p_pinned_position: am.pinnedPosition,
                    p_date: am.date,
                    p_impressions: am.impressions,
                    p_clicks: am.clicks,
                    p_cost_micros: am.costMicros,
                    p_conversions: am.conversions,
                    p_conversion_value: am.conversionValue,
                  });
                  totalAssetMetrics++;
                } catch {
                  // Asset metric function might not exist yet
                }
              }

              console.log(`  Synced ${totalAssetMetrics} asset metrics`);
            }
          } catch (err) {
            console.error(`  Error fetching ads:`, err);
          }
        }

        // 5. Fetch and upsert auction insights (competitive metrics)
        if (syncAuctionInsights) {
          try {
            const auctionInsights = await fetchAuctionInsights(
              accessToken,
              cid,
              startDateStr,
              endDateStr,
            );
            console.log(
              `  Found ${auctionInsights.length} auction insight rows`,
            );

            // Group by domain+campaign for master records
            const insightMap = new Map<
              string,
              {
                info: AuctionInsightMetric;
                internalId?: number;
              }
            >();

            for (const ai of auctionInsights) {
              const key = `${ai.campaignId}::${ai.displayDomain}`;
              if (!insightMap.has(key)) {
                insightMap.set(key, { info: ai });
              }
            }

            // Upsert auction insight master records
            for (const [, data] of insightMap) {
              const internalCampaignId = campaignMap.get(
                data.info.campaignId,
              )?.internalId;
              // Campaign ID is optional for auction insights (can be account-level)

              try {
                const insightId = (await rpcCall(
                  supabase,
                  "google_ads_upsert_auction_insight",
                  {
                    p_customer_id: cid,
                    p_campaign_id: internalCampaignId || null,
                    p_display_domain: data.info.displayDomain,
                    p_is_you: data.info.isYou,
                    p_date: data.info.date,
                  },
                )) as number;
                data.internalId = insightId;
                totalAuctionInsights++;
              } catch {
                // Auction insight function might not exist yet
              }
            }

            // Upsert daily metrics
            for (const ai of auctionInsights) {
              const key = `${ai.campaignId}::${ai.displayDomain}`;
              const masterRecord = insightMap.get(key);
              if (!masterRecord?.internalId) continue;

              try {
                await rpcCall(
                  supabase,
                  "google_ads_upsert_auction_insight_metric",
                  {
                    p_auction_insight_id: masterRecord.internalId,
                    p_date: ai.date,
                    p_impression_share: ai.impressionShare,
                    p_overlap_rate: ai.overlapRate,
                    p_position_above_rate: ai.positionAboveRate,
                    p_top_of_page_rate: ai.topOfPageRate,
                    p_abs_top_of_page_rate: ai.absTopOfPageRate,
                    p_outranking_share: ai.outrankingShare,
                  },
                );
                totalAuctionInsightMetrics++;
              } catch {
                // Auction insight metric function might not exist yet
              }
            }

            console.log(
              `  Synced ${totalAuctionInsights} auction insights, ${totalAuctionInsightMetrics} metrics`,
            );
          } catch (err) {
            console.error(`  Error fetching auction insights:`, err);
          }
        }

        // 6. Fetch and upsert keywords (optional)
        // Phase 2: Use fetchKeywordsWithQualityScore when syncQualityScores is enabled
        if (!skipKeywords) {
          const keywordMetrics = syncQualityScores
            ? await fetchKeywordsWithQualityScore(
                accessToken,
                cid,
                startDateStr,
                endDateStr,
              )
            : await fetchKeywordMetrics(
                accessToken,
                cid,
                startDateStr,
                endDateStr,
              );
          console.log(
            `  Found ${keywordMetrics.length} keyword metric rows${syncQualityScores ? " (with Quality Score)" : ""}`,
          );

          // Group by keyword
          const keywordMap = new Map<
            string,
            {
              info: KeywordMetric | KeywordWithQualityScore;
              internalId?: number;
            }
          >();
          for (const m of keywordMetrics) {
            if (!keywordMap.has(m.keywordId)) {
              keywordMap.set(m.keywordId, { info: m });
            }
          }

          // Upsert keywords (with Quality Score if available)
          for (const [keywordId, data] of keywordMap) {
            const internalCampaignId = campaignMap.get(
              data.info.campaignId,
            )?.internalId;
            if (!internalCampaignId) continue;

            try {
              // Build params with optional Quality Score fields
              const params: Record<string, unknown> = {
                p_keyword_id: keywordId,
                p_campaign_id: internalCampaignId,
                p_ad_group_id: data.info.adGroupId,
                p_ad_group_name: data.info.adGroupName,
                p_keyword_text: data.info.keywordText,
                p_match_type: data.info.matchType,
                p_status: "ENABLED",
              };

              // Add Quality Score fields if available
              if (syncQualityScores && "qualityScore" in data.info) {
                const qs = data.info as KeywordWithQualityScore;
                params.p_quality_score = qs.qualityScore;
                params.p_creative_quality_score = qs.creativeQualityScore;
                params.p_post_click_quality_score = qs.postClickQualityScore;
                params.p_search_predicted_ctr = qs.searchPredictedCtr;
              }

              const internalId = (await rpcCall(
                supabase,
                "google_ads_upsert_keyword",
                params,
              )) as number;
              data.internalId = internalId;
              totalKeywords++;
            } catch {
              // Keyword function might not exist
            }
          }

          // Upsert keyword metrics
          for (const m of keywordMetrics) {
            const keywordData = keywordMap.get(m.keywordId);
            if (!keywordData?.internalId) continue;

            try {
              await rpcCall(supabase, "google_ads_upsert_keyword_metric", {
                p_keyword_id: keywordData.internalId,
                p_date: m.date,
                p_impressions: m.impressions,
                p_clicks: m.clicks,
                p_cost_micros: m.costMicros,
                p_conversions: m.conversions,
                p_conversion_value: m.conversionValue,
              });
              totalKeywordMetrics++;
            } catch {
              // Keyword metric function might not exist
            }
          }

          console.log(
            `  Synced ${keywordMap.size} keywords, ${keywordMetrics.length} keyword metrics`,
          );
        }

        // 4. Fetch and upsert search terms (optional)
        if (!skipSearchTerms) {
          try {
            const searchTermMetrics = await fetchSearchTermMetrics(
              accessToken,
              cid,
              startDateStr,
              endDateStr,
            );
            console.log(`  Found ${searchTermMetrics.length} search term rows`);

            // Upsert search terms
            for (const st of searchTermMetrics) {
              try {
                await rpcCall(supabase, "google_ads_upsert_search_term", {
                  p_customer_id: cid,
                  p_campaign_id: st.campaignId,
                  p_ad_group_id: st.adGroupId,
                  p_keyword_id: st.keywordId,
                  p_search_term: st.searchTerm,
                  p_query_match_type: st.queryMatchType,
                  p_date: st.date,
                  p_impressions: st.impressions,
                  p_clicks: st.clicks,
                  p_cost_micros: st.costMicros,
                  p_conversions: st.conversions,
                  p_conversion_value: st.conversionValue,
                });
                totalSearchTerms++;
              } catch {
                // Search term upsert function might not exist yet
              }
            }

            console.log(`  Synced ${totalSearchTerms} search terms`);
          } catch (err) {
            console.error(`  Error fetching search terms:`, err);
          }
        }
      } catch (err) {
        console.error(`Error processing customer ${cid}:`, err);
      }
    }

    const result = {
      status: "success",
      dateRange: { start: startDateStr, end: endDateStr },
      days,
      accounts: totalAccounts,
      campaigns: totalCampaigns,
      campaignMetrics: totalMetrics,
      keywords: totalKeywords,
      keywordMetrics: totalKeywordMetrics,
      searchTerms: totalSearchTerms,
      // Phase 2 counters
      adGroups: totalAdGroups,
      ads: totalAds,
      adMetrics: totalAdMetrics,
      budgetUtilization: totalBudgetUtilization,
      // Phase 3 counters
      assetMetrics: totalAssetMetrics,
      // Phase 4 counters
      auctionInsights: totalAuctionInsights,
      auctionInsightMetrics: totalAuctionInsightMetrics,
      timestamp: new Date().toISOString(),
    };

    console.log("Sync complete:", result);

    return new Response(JSON.stringify(result), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Sync error:", error);
    return new Response(
      JSON.stringify({ error: "Sync failed", details: String(error) }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});
