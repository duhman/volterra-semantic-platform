/**
 * Sync Google Ads keyword data directly from Google Ads API
 *
 * Fetches keyword-level metrics and stores in target Supabase
 *
 * Usage: npx tsx scripts/sync-google-ads-keywords.ts [--days=30]
 *
 * Required env vars:
 *   GOOGLE_ADS_DEVELOPER_TOKEN
 *   GOOGLE_ADS_CLIENT_ID
 *   GOOGLE_ADS_CLIENT_SECRET
 *   GOOGLE_ADS_REFRESH_TOKEN
 *   GOOGLE_ADS_LOGIN_CUSTOMER_ID
 *   GOOGLE_ADS_CUSTOMER_IDS (comma-separated)
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */

import dotenv from "dotenv";
// Override shell env vars with .env file values (shell has self-hosted URL)
dotenv.config({ override: true });

import { GoogleAdsApi } from "google-ads-api";
import { createClient } from "@supabase/supabase-js";

// Target database
const TARGET_URL = process.env.SUPABASE_URL!;
const TARGET_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

// Create Supabase client for RPC calls
const supabase = createClient(TARGET_URL, TARGET_KEY);

// Parse command line args
const args = process.argv.slice(2);
const daysArg = args.find((a) => a.startsWith("--days="));
const DAYS_TO_SYNC = daysArg ? parseInt(daysArg.split("=")[1]) : 30;

interface KeywordMetric {
  keywordId: string;
  keywordText: string;
  matchType: string;
  campaignId: string;
  campaignName: string;
  adGroupId: string;
  adGroupName: string;
  date: string;
  impressions: number;
  clicks: number;
  costMicros: number;
  conversions: number;
  conversionValue: number;
}

async function getGoogleAdsClient() {
  const developerToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
  const clientId = process.env.GOOGLE_ADS_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET;

  if (!developerToken || !clientId || !clientSecret) {
    throw new Error(
      "Missing Google Ads API credentials. Set GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET",
    );
  }

  return new GoogleAdsApi({
    client_id: clientId,
    client_secret: clientSecret,
    developer_token: developerToken,
  });
}

async function fetchKeywordMetrics(
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<KeywordMetric[]> {
  const api = await getGoogleAdsClient();
  const refreshToken = process.env.GOOGLE_ADS_REFRESH_TOKEN;
  const loginCustomerId = process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID;

  if (!refreshToken) {
    throw new Error("Missing GOOGLE_ADS_REFRESH_TOKEN");
  }

  const customer = api.Customer({
    customer_id: customerId,
    login_customer_id: loginCustomerId,
    refresh_token: refreshToken,
  });

  // GAQL query for keyword metrics
  const query = `
    SELECT
      ad_group_criterion.criterion_id,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      ad_group_criterion.status,
      campaign.id,
      campaign.name,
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

  const rows: KeywordMetric[] = [];
  const response = await customer.query(query);

  for (const row of response) {
    rows.push({
      keywordId: String(row.ad_group_criterion?.criterion_id ?? ""),
      keywordText: row.ad_group_criterion?.keyword?.text ?? "",
      matchType: String(row.ad_group_criterion?.keyword?.match_type ?? ""),
      campaignId: String(row.campaign?.id ?? ""),
      campaignName: row.campaign?.name ?? "",
      adGroupId: String(row.ad_group?.id ?? ""),
      adGroupName: row.ad_group?.name ?? "",
      date: row.segments?.date ?? startDate,
      impressions: row.metrics?.impressions ?? 0,
      clicks: row.metrics?.clicks ?? 0,
      costMicros: Number(row.metrics?.cost_micros ?? 0),
      conversions: row.metrics?.conversions ?? 0,
      conversionValue: row.metrics?.conversions_value ?? 0,
    });
  }

  return rows;
}

async function getCampaignIdMap(): Promise<Map<string, number>> {
  // Direct fetch to get campaign ID mapping - bypasses supabase-js client issues
  const map = new Map<string, number>();

  const customerId = process.env.GOOGLE_ADS_CUSTOMER_IDS?.split(",")[0] || "";

  // Use execFileSync with curl to avoid supabase-js schema cache issues
  const { execFileSync } = await import("child_process");
  try {
    const result = execFileSync(
      "curl",
      [
        "-s",
        "-X",
        "POST",
        `${TARGET_URL}/rest/v1/rpc/google_ads_get_campaigns`,
        "-H",
        `apikey: ${TARGET_KEY}`,
        "-H",
        `Authorization: Bearer ${TARGET_KEY}`,
        "-H",
        "Content-Type: application/json",
        "-d",
        JSON.stringify({ p_customer_id: customerId }),
      ],
      { encoding: "utf-8" },
    );

    const parsed = JSON.parse(result);
    // Handle error response vs array response
    if (parsed.error || parsed.code) {
      console.error("API error:", parsed);
      return map;
    }
    const campaigns = Array.isArray(parsed) ? parsed : [];

    // For each campaign, get internal ID via upsert
    for (const c of campaigns) {
      const upsertResult = execFileSync(
        "curl",
        [
          "-s",
          "-X",
          "POST",
          `${TARGET_URL}/rest/v1/rpc/google_ads_upsert_campaign`,
          "-H",
          `apikey: ${TARGET_KEY}`,
          "-H",
          `Authorization: Bearer ${TARGET_KEY}`,
          "-H",
          "Content-Type: application/json",
          "-d",
          JSON.stringify({
            p_campaign_id: c.campaign_id,
            p_account_id: 1,
            p_name: c.name,
            p_status: c.status,
            p_type: c.type,
            p_budget_amount_micros: c.budget_amount_micros,
          }),
        ],
        { encoding: "utf-8" },
      );

      const id = JSON.parse(upsertResult);
      if (typeof id === "number") {
        map.set(c.campaign_id, id);
      }
    }
  } catch (err) {
    console.error("Failed to fetch campaigns via curl:", err);
  }

  return map;
}

async function main() {
  console.log("Starting Google Ads keyword sync...\n");

  // Verify config
  if (!TARGET_URL || !TARGET_KEY) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  const customerIds = process.env.GOOGLE_ADS_CUSTOMER_IDS?.split(",") || [];
  if (customerIds.length === 0) {
    throw new Error("Missing GOOGLE_ADS_CUSTOMER_IDS");
  }

  // Calculate date range
  const endDate = new Date();
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - DAYS_TO_SYNC);

  const startDateStr = startDate.toISOString().split("T")[0];
  const endDateStr = endDate.toISOString().split("T")[0];

  console.log(
    `Date range: ${startDateStr} to ${endDateStr} (${DAYS_TO_SYNC} days)\n`,
  );

  // Get campaign ID mapping
  console.log("Fetching campaign ID mapping...");
  const campaignIdMap = await getCampaignIdMap();
  console.log(`  Found ${campaignIdMap.size} campaigns\n`);

  let totalKeywords = 0;
  let totalMetrics = 0;

  for (const customerId of customerIds) {
    console.log(`Processing customer ${customerId}...`);

    try {
      // Fetch keyword metrics from Google Ads API
      console.log("  Fetching keyword metrics from Google Ads API...");
      const metrics = await fetchKeywordMetrics(
        customerId.trim(),
        startDateStr,
        endDateStr,
      );
      console.log(`  Found ${metrics.length} keyword metric rows`);

      // Group by keyword to get unique keywords
      const keywordMap = new Map<
        string,
        { keyword: KeywordMetric; internalId?: number }
      >();

      for (const m of metrics) {
        if (!keywordMap.has(m.keywordId)) {
          keywordMap.set(m.keywordId, { keyword: m });
        }
      }

      console.log(`  Found ${keywordMap.size} unique keywords`);

      // Upsert keywords
      console.log("  Upserting keywords...");
      for (const [keywordId, data] of keywordMap) {
        const internalCampaignId = campaignIdMap.get(data.keyword.campaignId);
        if (!internalCampaignId) {
          continue; // Skip keywords for campaigns we don't have
        }

        const resp = await fetch(
          TARGET_URL + "/rest/v1/rpc/google_ads_upsert_keyword",
          {
            method: "POST",
            headers: {
              apikey: TARGET_KEY,
              Authorization: "Bearer " + TARGET_KEY,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              p_keyword_id: keywordId,
              p_campaign_id: internalCampaignId,
              p_ad_group_id: data.keyword.adGroupId,
              p_ad_group_name: data.keyword.adGroupName,
              p_keyword_text: data.keyword.keywordText,
              p_match_type: data.keyword.matchType,
              p_status: "ENABLED",
            }),
          },
        );

        if (resp.ok) {
          const internalId = await resp.json();
          data.internalId = internalId;
          totalKeywords++;
        } else {
          console.error(
            `    Failed to upsert keyword ${keywordId}:`,
            await resp.text(),
          );
        }
      }

      // Upsert keyword metrics
      console.log("  Upserting keyword metrics...");
      for (let i = 0; i < metrics.length; i++) {
        const m = metrics[i];
        const keywordData = keywordMap.get(m.keywordId);
        if (!keywordData?.internalId) {
          continue;
        }

        const resp = await fetch(
          TARGET_URL + "/rest/v1/rpc/google_ads_upsert_keyword_metric",
          {
            method: "POST",
            headers: {
              apikey: TARGET_KEY,
              Authorization: "Bearer " + TARGET_KEY,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              p_keyword_id: keywordData.internalId,
              p_date: m.date,
              p_impressions: m.impressions,
              p_clicks: m.clicks,
              p_cost_micros: m.costMicros,
              p_conversions: m.conversions,
              p_conversion_value: m.conversionValue,
            }),
          },
        );

        if (resp.ok) {
          totalMetrics++;
        }

        // Progress update
        if ((i + 1) % 100 === 0 || i === metrics.length - 1) {
          process.stdout.write(`    Progress: ${i + 1}/${metrics.length}\r`);
        }
      }
      console.log("");
    } catch (error) {
      console.error(`  Error processing customer ${customerId}:`, error);
    }
  }

  console.log("\n" + "=".repeat(50));
  console.log("Google Ads keyword sync complete!");
  console.log(`  Keywords: ${totalKeywords}`);
  console.log(`  Metrics: ${totalMetrics}`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
