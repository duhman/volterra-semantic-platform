/**
 * Sync Google Ads data directly from Google Ads API
 *
 * Fetches accounts, campaigns, campaign metrics, keywords, and keyword metrics
 * directly from the Google Ads API (bypasses legacy Supabase project).
 *
 * Usage:
 *   npx tsx scripts/sync-google-ads-direct.ts                    # Last 30 days
 *   npx tsx scripts/sync-google-ads-direct.ts --days=90          # Last 90 days
 *   npx tsx scripts/sync-google-ads-direct.ts --start=2024-01-01 --end=2025-12-31  # Date range
 *   npx tsx scripts/sync-google-ads-direct.ts --skip-keywords    # Skip keyword sync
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
// Override shell env vars with .env file values
dotenv.config({ override: true });

import { GoogleAdsApi } from "google-ads-api";

// Target database
const TARGET_URL = process.env.SUPABASE_URL!;
const TARGET_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

// Parse command line args
const args = process.argv.slice(2);
const daysArg = args.find((a) => a.startsWith("--days="));
const startArg = args.find((a) => a.startsWith("--start="));
const endArg = args.find((a) => a.startsWith("--end="));
const skipKeywords = args.includes("--skip-keywords");

// Calculate date range
let startDate: Date;
let endDate: Date;

if (startArg && endArg) {
  startDate = new Date(startArg.split("=")[1]);
  endDate = new Date(endArg.split("=")[1]);
} else {
  const days = daysArg ? parseInt(daysArg.split("=")[1]) : 30;
  endDate = new Date();
  startDate = new Date();
  startDate.setDate(startDate.getDate() - days);
}

const startDateStr = startDate.toISOString().split("T")[0];
const endDateStr = endDate.toISOString().split("T")[0];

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

async function getGoogleAdsClient(): Promise<GoogleAdsApi> {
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

async function fetchAccountInfo(
  customerId: string,
): Promise<{ name: string; currency: string; timezone: string } | null> {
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
    const response = await customer.query(query);
    const row = response[0];
    if (row) {
      return {
        name: row.customer?.descriptive_name || `Account ${customerId}`,
        currency: row.customer?.currency_code || "NOK",
        timezone: row.customer?.time_zone || "Europe/Oslo",
      };
    }
  } catch (err) {
    console.error(`  Failed to fetch account info: ${err}`);
  }
  return null;
}

async function fetchCampaignMetrics(
  customerId: string,
  start: string,
  end: string,
): Promise<CampaignMetric[]> {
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

  // GAQL query for campaign metrics with daily breakdown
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
    WHERE segments.date BETWEEN '${start}' AND '${end}'
      AND campaign.status != 'REMOVED'
    ORDER BY segments.date DESC, metrics.cost_micros DESC
  `;

  const rows: CampaignMetric[] = [];
  const response = await customer.query(query);

  for (const row of response) {
    rows.push({
      campaignId: String(row.campaign?.id ?? ""),
      campaignName: row.campaign?.name ?? "",
      status: String(row.campaign?.status ?? ""),
      type: String(row.campaign?.advertising_channel_type ?? ""),
      budgetMicros: Number(row.campaign_budget?.amount_micros ?? 0),
      date: row.segments?.date ?? start,
      impressions: row.metrics?.impressions ?? 0,
      clicks: row.metrics?.clicks ?? 0,
      costMicros: Number(row.metrics?.cost_micros ?? 0),
      conversions: row.metrics?.conversions ?? 0,
      conversionValue: row.metrics?.conversions_value ?? 0,
    });
  }

  return rows;
}

async function fetchKeywordMetrics(
  customerId: string,
  start: string,
  end: string,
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

  const query = `
    SELECT
      ad_group_criterion.criterion_id,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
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
    WHERE segments.date BETWEEN '${start}' AND '${end}'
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
      date: row.segments?.date ?? start,
      impressions: row.metrics?.impressions ?? 0,
      clicks: row.metrics?.clicks ?? 0,
      costMicros: Number(row.metrics?.cost_micros ?? 0),
      conversions: row.metrics?.conversions ?? 0,
      conversionValue: row.metrics?.conversions_value ?? 0,
    });
  }

  return rows;
}

async function rpcCall(
  functionName: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const resp = await fetch(`${TARGET_URL}/rest/v1/rpc/${functionName}`, {
    method: "POST",
    headers: {
      apikey: TARGET_KEY,
      Authorization: `Bearer ${TARGET_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`RPC ${functionName} failed: ${text}`);
  }

  return resp.json();
}

async function main() {
  console.log("=".repeat(60));
  console.log("Google Ads Direct Sync");
  console.log("=".repeat(60));
  console.log(`Date range: ${startDateStr} to ${endDateStr}`);
  console.log(`Skip keywords: ${skipKeywords}`);
  console.log("");

  // Verify config
  if (!TARGET_URL || !TARGET_KEY) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  const customerIds = process.env.GOOGLE_ADS_CUSTOMER_IDS?.split(",") || [];
  if (customerIds.length === 0) {
    throw new Error("Missing GOOGLE_ADS_CUSTOMER_IDS");
  }

  let totalAccounts = 0;
  let totalCampaigns = 0;
  let totalMetrics = 0;
  let totalKeywords = 0;
  let totalKeywordMetrics = 0;

  for (const customerId of customerIds) {
    const cid = customerId.trim();
    console.log(`\n${"─".repeat(50)}`);
    console.log(`Customer: ${cid}`);
    console.log("─".repeat(50));

    try {
      // 1. Fetch and upsert account
      console.log("  Fetching account info...");
      const accountInfo = await fetchAccountInfo(cid);
      if (accountInfo) {
        const accountId = (await rpcCall("google_ads_upsert_account", {
          p_customer_id: cid,
          p_descriptive_name: accountInfo.name,
          p_currency_code: accountInfo.currency,
          p_time_zone: accountInfo.timezone,
        })) as number;

        console.log(
          `  ✓ Account: ${accountInfo.name} (ID: ${accountId}, ${accountInfo.currency})`,
        );
        totalAccounts++;

        // 2. Fetch campaign metrics from Google Ads API
        console.log(
          `  Fetching campaign metrics (${startDateStr} to ${endDateStr})...`,
        );
        const campaignMetrics = await fetchCampaignMetrics(
          cid,
          startDateStr,
          endDateStr,
        );
        console.log(`  Found ${campaignMetrics.length} campaign metric rows`);

        // Group by campaign to get unique campaigns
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
        console.log(`  Upserting ${campaignMap.size} campaigns...`);
        for (const [campaignId, data] of campaignMap) {
          const internalId = (await rpcCall("google_ads_upsert_campaign", {
            p_campaign_id: campaignId,
            p_account_id: accountId,
            p_name: data.info.campaignName,
            p_status: data.info.status,
            p_type: data.info.type,
            p_budget_amount_micros: data.info.budgetMicros,
          })) as number;

          data.internalId = internalId;
          totalCampaigns++;
        }
        console.log(`  ✓ Upserted ${campaignMap.size} campaigns`);

        // Upsert campaign metrics
        console.log(`  Upserting ${campaignMetrics.length} metric rows...`);
        for (let i = 0; i < campaignMetrics.length; i++) {
          const m = campaignMetrics[i];
          const campaignData = campaignMap.get(m.campaignId);
          if (!campaignData?.internalId) continue;

          await rpcCall("google_ads_upsert_metric", {
            p_campaign_id: campaignData.internalId,
            p_date: m.date,
            p_impressions: m.impressions,
            p_clicks: m.clicks,
            p_cost_micros: m.costMicros,
            p_conversions: m.conversions,
            p_conversion_value: m.conversionValue,
          });

          totalMetrics++;

          // Progress update
          if ((i + 1) % 100 === 0 || i === campaignMetrics.length - 1) {
            process.stdout.write(
              `    Progress: ${i + 1}/${campaignMetrics.length}\r`,
            );
          }
        }
        console.log(
          `\n  ✓ Upserted ${campaignMetrics.length} campaign metrics`,
        );

        // 3. Fetch and upsert keywords (optional)
        if (!skipKeywords) {
          console.log(
            `  Fetching keyword metrics (${startDateStr} to ${endDateStr})...`,
          );
          const keywordMetrics = await fetchKeywordMetrics(
            cid,
            startDateStr,
            endDateStr,
          );
          console.log(`  Found ${keywordMetrics.length} keyword metric rows`);

          // Group by keyword to get unique keywords
          const keywordMap = new Map<
            string,
            { info: KeywordMetric; internalId?: number }
          >();
          for (const m of keywordMetrics) {
            if (!keywordMap.has(m.keywordId)) {
              keywordMap.set(m.keywordId, { info: m });
            }
          }

          // Upsert keywords
          console.log(`  Upserting ${keywordMap.size} keywords...`);
          for (const [keywordId, data] of keywordMap) {
            const internalCampaignId = campaignMap.get(
              data.info.campaignId,
            )?.internalId;
            if (!internalCampaignId) continue;

            try {
              const internalId = (await rpcCall("google_ads_upsert_keyword", {
                p_keyword_id: keywordId,
                p_campaign_id: internalCampaignId,
                p_ad_group_id: data.info.adGroupId,
                p_ad_group_name: data.info.adGroupName,
                p_keyword_text: data.info.keywordText,
                p_match_type: data.info.matchType,
                p_status: "ENABLED",
              })) as number;

              data.internalId = internalId;
              totalKeywords++;
            } catch {
              // Keyword upsert function might not exist yet
            }
          }
          console.log(`  ✓ Upserted ${keywordMap.size} keywords`);

          // Upsert keyword metrics
          console.log(
            `  Upserting ${keywordMetrics.length} keyword metrics...`,
          );
          for (let i = 0; i < keywordMetrics.length; i++) {
            const m = keywordMetrics[i];
            const keywordData = keywordMap.get(m.keywordId);
            if (!keywordData?.internalId) continue;

            try {
              await rpcCall("google_ads_upsert_keyword_metric", {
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
              // Keyword metric upsert function might not exist yet
            }

            // Progress update
            if ((i + 1) % 100 === 0 || i === keywordMetrics.length - 1) {
              process.stdout.write(
                `    Progress: ${i + 1}/${keywordMetrics.length}\r`,
              );
            }
          }
          console.log(
            `\n  ✓ Upserted ${keywordMetrics.length} keyword metrics`,
          );
        }
      } else {
        console.log(`  ✗ Failed to fetch account info`);
      }
    } catch (error) {
      console.error(`  ✗ Error: ${error}`);
    }
  }

  console.log("\n" + "=".repeat(60));
  console.log("Sync Complete!");
  console.log("=".repeat(60));
  console.log(`  Date Range: ${startDateStr} to ${endDateStr}`);
  console.log(`  Accounts:        ${totalAccounts}`);
  console.log(`  Campaigns:       ${totalCampaigns}`);
  console.log(`  Campaign Metrics: ${totalMetrics}`);
  if (!skipKeywords) {
    console.log(`  Keywords:        ${totalKeywords}`);
    console.log(`  Keyword Metrics: ${totalKeywordMetrics}`);
  }
  console.log("=".repeat(60));
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
