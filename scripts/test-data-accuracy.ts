import { createClient } from "@supabase/supabase-js";
import * as dotenv from "dotenv";
dotenv.config();

const supabase = createClient(
  process.env.SUPABASE_URL as string,
  process.env.SUPABASE_SERVICE_ROLE_KEY as string,
);

interface InsightsResult {
  total_impressions: number;
  total_clicks: number;
  total_cost_micros: number;
  total_conversions: number;
  total_conversion_value: number;
  avg_ctr: number;
  avg_cpc_micros: number;
  avg_cpa_micros: number;
  overall_roas: number;
  active_campaigns: number;
  total_budget_micros: number;
}

interface KeywordResult {
  keyword_id: string;
  keyword_text: string;
  match_type: string;
  campaign_name: string;
  ad_group_name: string;
  impressions: number;
  clicks: number;
  cost_micros: number;
  conversions: number;
  conversion_value: number;
  ctr: number;
  cpc_micros: number;
  cpa_micros: number;
}

function formatNOK(micros: number): string {
  return (
    "NOK " +
    (micros / 1_000_000).toLocaleString("nb-NO", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function pctChange(curr: number, prev: number): string {
  if (prev === 0) return "N/A";
  const change = ((curr - prev) / prev) * 100;
  return (change >= 0 ? "+" : "") + change.toFixed(1) + "%";
}

async function runTests() {
  const customerId = "YOUR_GOOGLE_ADS_CUSTOMER_ID"; // Volterra Norge

  console.log("\n" + "=".repeat(70));
  console.log("GOOGLE ADS GPT - DATA ACCURACY TESTS");
  console.log("=".repeat(70));
  console.log(
    "These are the EXACT queries the GPT makes via the Edge Function\n",
  );

  // TEST 1: December 2025 Insights
  console.log("📊 TEST 1: December 2025 Insights");
  console.log("-".repeat(50));

  const { data: dec2025, error: e1 } = await supabase.rpc(
    "google_ads_get_insights",
    {
      p_customer_id: customerId,
      p_start_date: "2025-12-01",
      p_end_date: "2025-12-31",
    },
  );

  if (e1) {
    console.error("Error:", e1);
    return;
  }

  const d1 = (dec2025 as InsightsResult[])?.[0] || ({} as InsightsResult);
  console.log(
    `  Impressions:  ${(d1.total_impressions || 0).toLocaleString()}`,
  );
  console.log(`  Clicks:       ${(d1.total_clicks || 0).toLocaleString()}`);
  console.log(`  Spend:        ${formatNOK(d1.total_cost_micros || 0)}`);
  console.log(`  Conversions:  ${(d1.total_conversions || 0).toFixed(1)}`);
  console.log(`  Avg CTR:      ${(d1.avg_ctr || 0).toFixed(2)}%`);
  console.log(`  Avg CPC:      ${formatNOK(d1.avg_cpc_micros || 0)}`);

  // TEST 2: November 2025 (for MoM comparison)
  console.log("\n📈 TEST 2: Month-over-Month (Nov 2025 vs Dec 2025)");
  console.log("-".repeat(50));

  const { data: nov2025, error: e2 } = await supabase.rpc(
    "google_ads_get_insights",
    {
      p_customer_id: customerId,
      p_start_date: "2025-11-01",
      p_end_date: "2025-11-30",
    },
  );

  if (e2) {
    console.error("Error:", e2);
    return;
  }

  const d2 = (nov2025 as InsightsResult[])?.[0] || ({} as InsightsResult);

  console.log(
    `  ${"Metric".padEnd(15)} | ${"Nov 2025".padEnd(14)} | ${"Dec 2025".padEnd(14)} | Change`,
  );
  console.log("  " + "-".repeat(60));
  console.log(
    `  ${"Impressions".padEnd(15)} | ${(d2.total_impressions || 0).toLocaleString().padEnd(14)} | ${(d1.total_impressions || 0).toLocaleString().padEnd(14)} | ${pctChange(d1.total_impressions || 0, d2.total_impressions || 0)}`,
  );
  console.log(
    `  ${"Clicks".padEnd(15)} | ${(d2.total_clicks || 0).toLocaleString().padEnd(14)} | ${(d1.total_clicks || 0).toLocaleString().padEnd(14)} | ${pctChange(d1.total_clicks || 0, d2.total_clicks || 0)}`,
  );
  console.log(
    `  ${"Spend (NOK)".padEnd(15)} | ${((d2.total_cost_micros || 0) / 1e6).toFixed(2).padEnd(14)} | ${((d1.total_cost_micros || 0) / 1e6).toFixed(2).padEnd(14)} | ${pctChange(d1.total_cost_micros || 0, d2.total_cost_micros || 0)}`,
  );
  console.log(
    `  ${"Conversions".padEnd(15)} | ${(d2.total_conversions || 0).toFixed(1).padEnd(14)} | ${(d1.total_conversions || 0).toFixed(1).padEnd(14)} | ${pctChange(d1.total_conversions || 0, d2.total_conversions || 0)}`,
  );

  // TEST 3: December 2024 (for YoY comparison)
  console.log("\n📅 TEST 3: Year-over-Year (Dec 2024 vs Dec 2025)");
  console.log("-".repeat(50));

  const { data: dec2024, error: e3 } = await supabase.rpc(
    "google_ads_get_insights",
    {
      p_customer_id: customerId,
      p_start_date: "2024-12-01",
      p_end_date: "2024-12-31",
    },
  );

  if (e3) {
    console.error("Error:", e3);
    return;
  }

  const d3 = (dec2024 as InsightsResult[])?.[0] || ({} as InsightsResult);

  console.log(
    `  ${"Metric".padEnd(15)} | ${"Dec 2024".padEnd(14)} | ${"Dec 2025".padEnd(14)} | YoY Change`,
  );
  console.log("  " + "-".repeat(65));
  console.log(
    `  ${"Impressions".padEnd(15)} | ${(d3.total_impressions || 0).toLocaleString().padEnd(14)} | ${(d1.total_impressions || 0).toLocaleString().padEnd(14)} | ${pctChange(d1.total_impressions || 0, d3.total_impressions || 0)}`,
  );
  console.log(
    `  ${"Clicks".padEnd(15)} | ${(d3.total_clicks || 0).toLocaleString().padEnd(14)} | ${(d1.total_clicks || 0).toLocaleString().padEnd(14)} | ${pctChange(d1.total_clicks || 0, d3.total_clicks || 0)}`,
  );
  console.log(
    `  ${"Spend (NOK)".padEnd(15)} | ${((d3.total_cost_micros || 0) / 1e6).toFixed(2).padEnd(14)} | ${((d1.total_cost_micros || 0) / 1e6).toFixed(2).padEnd(14)} | ${pctChange(d1.total_cost_micros || 0, d3.total_cost_micros || 0)}`,
  );
  console.log(
    `  ${"Conversions".padEnd(15)} | ${(d3.total_conversions || 0).toFixed(1).padEnd(14)} | ${(d1.total_conversions || 0).toFixed(1).padEnd(14)} | ${pctChange(d1.total_conversions || 0, d3.total_conversions || 0)}`,
  );

  // TEST 4: Top Keywords by Conversions (last 30 days)
  console.log("\n🔑 TEST 4: Top Keywords by Conversions (Last 30 Days)");
  console.log("-".repeat(50));

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const startDate = thirtyDaysAgo.toISOString().split("T")[0];
  const endDate = new Date().toISOString().split("T")[0];

  const { data: keywords, error: e4 } = await supabase.rpc(
    "google_ads_get_keywords",
    {
      p_customer_id: customerId,
      p_start_date: startDate,
      p_end_date: endDate,
      p_limit: 10,
      p_order_by: "conversions",
    },
  );

  if (e4) {
    console.error("Error:", e4);
    return;
  }

  const kwList = (keywords as KeywordResult[]) || [];

  console.log(
    `  ${"Keyword".padEnd(28)} | ${"Conv".padStart(5)} | ${"CPA (NOK)".padStart(10)} | ${"Clicks".padStart(6)}`,
  );
  console.log("  " + "-".repeat(58));

  for (const k of kwList.slice(0, 10)) {
    const cpa =
      k.conversions > 0
        ? ((k.cost_micros || 0) / 1e6 / k.conversions).toFixed(2)
        : "N/A";
    console.log(
      `  ${(k.keyword_text || "").substring(0, 28).padEnd(28)} | ${(k.conversions || 0).toFixed(1).padStart(5)} | ${cpa.toString().padStart(10)} | ${(k.clicks || 0).toString().padStart(6)}`,
    );
  }

  // TEST 5: Campaigns data
  console.log("\n🎯 TEST 5: Campaign Performance (December 2025)");
  console.log("-".repeat(50));

  const { data: campaigns, error: e5 } = await supabase.rpc(
    "google_ads_get_campaigns",
    {
      p_customer_id: customerId,
      p_start_date: "2025-12-01",
      p_end_date: "2025-12-31",
    },
  );

  if (e5) {
    console.error("Error:", e5);
    return;
  }

  interface CampaignResult {
    name: string;
    status: string;
    impressions: number;
    clicks: number;
    cost_micros: number;
    conversions: number;
  }

  const campList = (campaigns as CampaignResult[]) || [];

  console.log(
    `  ${"Campaign".padEnd(32)} | ${"Status".padEnd(8)} | ${"Impr".padStart(8)} | ${"Clicks".padStart(6)} | ${"Spend".padStart(12)}`,
  );
  console.log("  " + "-".repeat(75));

  for (const c of campList) {
    console.log(
      `  ${(c.name || "").substring(0, 32).padEnd(32)} | ${(c.status || "").padEnd(8)} | ${(c.impressions || 0).toLocaleString().padStart(8)} | ${(c.clicks || 0).toString().padStart(6)} | ${formatNOK(c.cost_micros || 0).padStart(12)}`,
    );
  }

  console.log("\n" + "=".repeat(70));
  console.log("✅ All tests completed successfully!");
  console.log("=".repeat(70) + "\n");
}

runTests().catch(console.error);
