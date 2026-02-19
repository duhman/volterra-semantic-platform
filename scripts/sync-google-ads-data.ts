/**
 * Sync Google Ads data from source Supabase to target
 *
 * Source: your-source-project-id (Prisma tables: Account, Campaign, CampaignMetric)
 * Target: your-supabase-project-id (schema: google_ads_api)
 *
 * Usage: npx tsx scripts/sync-google-ads-data.ts
 */

import "dotenv/config";

// Source database (from google-ads-api project)
const SOURCE_URL = process.env.SOURCE_SUPABASE_URL!;
const SOURCE_KEY = process.env.SOURCE_SUPABASE_SERVICE_ROLE_KEY!;

// Target database
const TARGET_URL = process.env.SUPABASE_URL!;
const TARGET_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

interface Account {
  id: number;
  customerId: string;
  descriptiveName: string | null;
  currencyCode: string | null;
  timeZone: string | null;
  managerCustomerId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Campaign {
  id: number;
  campaignId: string;
  accountId: number;
  name: string | null;
  status: string | null;
  type: string | null;
  budgetAmountMicros: string | null;
  startDate: string | null;
  endDate: string | null;
}

interface CampaignMetric {
  id: number;
  campaignId: number;
  date: string;
  impressions: number | null;
  clicks: number | null;
  costMicros: string | null;
  conversions: number | null;
  conversionValue: number | null;
}

async function fetchFromSource<T>(table: string): Promise<T[]> {
  const response = await fetch(SOURCE_URL + "/rest/v1/" + table + "?select=*", {
    headers: {
      apikey: SOURCE_KEY,
      Authorization: "Bearer " + SOURCE_KEY,
    },
  });

  if (!response.ok) {
    throw new Error("Failed to fetch " + table + ": " + response.status);
  }

  return response.json();
}

async function main() {
  console.log("Starting Google Ads data sync...\n");

  // Verify target connection
  if (!TARGET_URL || !TARGET_KEY) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  // 1. Fetch and sync Accounts
  console.log("Fetching accounts from source...");
  const accounts = await fetchFromSource<Account>("Account");
  console.log("  Found " + accounts.length + " accounts");

  const accountIdMap = new Map<number, number>();

  for (const account of accounts) {
    // Use RPC function for upsert
    const insertResp = await fetch(
      TARGET_URL + "/rest/v1/rpc/google_ads_upsert_account",
      {
        method: "POST",
        headers: {
          apikey: TARGET_KEY,
          Authorization: "Bearer " + TARGET_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_customer_id: account.customerId,
          p_descriptive_name: account.descriptiveName,
          p_currency_code: account.currencyCode,
          p_time_zone: account.timeZone,
          p_manager_customer_id: account.managerCustomerId,
        }),
      },
    );

    if (insertResp.ok) {
      const newId = await insertResp.json();
      if (newId) {
        accountIdMap.set(account.id, newId);
      }
    } else {
      const err = await insertResp.text();
      console.error(
        "  Failed to insert account " + account.customerId + ": " + err,
      );
    }
  }
  console.log("  Synced " + accountIdMap.size + " accounts\n");

  // 2. Fetch and sync Campaigns
  console.log("Fetching campaigns from source...");
  const campaigns = await fetchFromSource<Campaign>("Campaign");
  console.log("  Found " + campaigns.length + " campaigns");

  const campaignIdMap = new Map<number, number>();

  for (const campaign of campaigns) {
    const newAccountId = accountIdMap.get(campaign.accountId);
    if (!newAccountId) {
      console.warn(
        "  Skipping campaign " + campaign.campaignId + ": no matching account",
      );
      continue;
    }

    // Use RPC function for upsert
    const insertResp = await fetch(
      TARGET_URL + "/rest/v1/rpc/google_ads_upsert_campaign",
      {
        method: "POST",
        headers: {
          apikey: TARGET_KEY,
          Authorization: "Bearer " + TARGET_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_campaign_id: campaign.campaignId,
          p_account_id: newAccountId,
          p_name: campaign.name,
          p_status: campaign.status,
          p_type: campaign.type,
          p_budget_amount_micros: campaign.budgetAmountMicros
            ? Number(campaign.budgetAmountMicros)
            : null,
          p_start_date: campaign.startDate,
          p_end_date: campaign.endDate,
        }),
      },
    );

    if (insertResp.ok) {
      const newId = await insertResp.json();
      if (newId) {
        campaignIdMap.set(campaign.id, newId);
      }
    } else {
      const err = await insertResp.text();
      console.error(
        "  Failed to insert campaign " + campaign.campaignId + ": " + err,
      );
    }
  }
  console.log("  Synced " + campaignIdMap.size + " campaigns\n");

  // 3. Fetch and sync CampaignMetrics
  console.log("Fetching campaign metrics from source...");
  const metrics = await fetchFromSource<CampaignMetric>("CampaignMetric");
  console.log("  Found " + metrics.length + " metrics");

  let metricsCount = 0;

  for (let i = 0; i < metrics.length; i++) {
    const m = metrics[i];
    const newCampaignId = campaignIdMap.get(m.campaignId);

    if (!newCampaignId) {
      continue; // Skip metrics for campaigns we couldn't sync
    }

    // Use RPC function for upsert
    const insertResp = await fetch(
      TARGET_URL + "/rest/v1/rpc/google_ads_upsert_metric",
      {
        method: "POST",
        headers: {
          apikey: TARGET_KEY,
          Authorization: "Bearer " + TARGET_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_campaign_id: newCampaignId,
          p_date: m.date.split("T")[0],
          p_impressions: m.impressions,
          p_clicks: m.clicks,
          p_cost_micros: m.costMicros ? Number(m.costMicros) : null,
          p_conversions: m.conversions,
          p_conversion_value: m.conversionValue,
        }),
      },
    );

    if (insertResp.ok) {
      metricsCount++;
    } else {
      const err = await insertResp.text();
      console.error("  Failed to insert metric: " + err);
    }

    // Progress update every 50 records
    if ((i + 1) % 50 === 0 || i === metrics.length - 1) {
      process.stdout.write(
        "  Progress: " + (i + 1) + "/" + metrics.length + "\r",
      );
    }
  }

  console.log("\n  Synced " + metricsCount + " metrics");

  console.log("\n" + "=".repeat(50));
  console.log("Google Ads data sync complete!");
  console.log("  Accounts: " + accountIdMap.size);
  console.log("  Campaigns: " + campaignIdMap.size);
  console.log("  Metrics: " + metricsCount);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
