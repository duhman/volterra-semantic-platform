# Landing Page Optimizer Agent System - Technical Specification

**Version**: 1.0.0
**Status**: Draft
**Created**: 2026-01-30
**Author**: Claude Code

---

## Executive Summary

A production-grade AI agent system that autonomously analyzes landing pages, correlates performance data with Google Ads Quality Scores, compares against competitors, and generates prioritized, actionable improvements. Built on the OpenAI Agents SDK with MCP integrations for extensibility.

### Business Value

| Metric             | Current State       | Target State                           |
| ------------------ | ------------------- | -------------------------------------- |
| Analysis frequency | Manual, ad-hoc      | Automated weekly                       |
| Data sources       | Quality Scores only | QS + PageSpeed + Content + Competitors |
| Time to insights   | 2-4 hours manual    | < 5 minutes automated                  |
| Actionability      | General advice      | Specific tasks in Notion               |
| Coverage           | Norway only         | Norway + Sweden                        |

---

## Table of Contents

1. [System Architecture](#1-system-architecture)
2. [Technology Stack](#2-technology-stack)
3. [Agent Specifications](#3-agent-specifications)
4. [MCP Server Integrations](#4-mcp-server-integrations)
5. [Custom Tools](#5-custom-tools)
6. [Data Models](#6-data-models)
7. [Execution Flows](#7-execution-flows)
8. [API Contracts](#8-api-contracts)
9. [Infrastructure](#9-infrastructure)
10. [Security & Authentication](#10-security--authentication)
11. [Cost Analysis](#11-cost-analysis)
12. [Implementation Phases](#12-implementation-phases)
13. [Testing Strategy](#13-testing-strategy)
14. [Appendices](#appendices)

---

## 1. System Architecture

### 1.1 High-Level Architecture

```
┌────────────────────────────────────────────────────────────────────────────────┐
│                    LANDING PAGE OPTIMIZER AGENT SYSTEM                         │
├────────────────────────────────────────────────────────────────────────────────┤
│                                                                                │
│  ┌─────────────────────────────────────────────────────────────────────────┐  │
│  │                    ORCHESTRATOR AGENT (Manager)                          │  │
│  │  Model: gpt-4o | Coordinates specialist agents, synthesizes findings     │  │
│  └─────────────────────────────────────────────────────────────────────────┘  │
│                                      │                                         │
│           ┌──────────────────────────┼──────────────────────────┐             │
│           │                          │                          │             │
│           ▼                          ▼                          ▼             │
│  ┌─────────────────┐      ┌─────────────────┐      ┌─────────────────┐       │
│  │  DATA COLLECTOR │      │ PAGE ANALYZER   │      │ COMPETITOR      │       │
│  │     AGENT       │      │    AGENT        │      │ INTEL AGENT     │       │
│  │  (gpt-4o-mini)  │      │   (gpt-4o)      │      │  (gpt-4o-mini)  │       │
│  └────────┬────────┘      └────────┬────────┘      └────────┬────────┘       │
│           │                        │                        │                 │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │                           MCP TOOL LAYER                                │  │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐     │  │
│  │  │Google Ads│ │Firecrawl │ │PageSpeed │ │  Notion  │ │   Exa    │     │  │
│  │  │   MCP    │ │   MCP    │ │   Tool   │ │   MCP    │ │   MCP    │     │  │
│  │  └──────────┘ └──────────┘ └──────────┘ └──────────┘ └──────────┘     │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
│                                      │                                         │
│  ┌─────────────────────────────────────────────────────────────────────────┐  │
│  │                      OUTPUT / ACTION LAYER                               │  │
│  │   • Structured JSON recommendations                                      │  │
│  │   • Notion tasks created automatically                                   │  │
│  │   • Slack alerts for HIGH priority issues                                │  │
│  │   • Weekly summary reports                                               │  │
│  └─────────────────────────────────────────────────────────────────────────┘  │
│                                                                                │
└────────────────────────────────────────────────────────────────────────────────┘
```

### 1.2 Data Flow

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│   Trigger   │────▶│    Data     │────▶│   Analysis  │────▶│   Output    │
│   Sources   │     │  Collection │     │   Pipeline  │     │   Actions   │
└─────────────┘     └─────────────┘     └─────────────┘     └─────────────┘
                           │                   │                   │
                           ▼                   ▼                   ▼
                    ┌─────────────┐     ┌─────────────┐     ┌─────────────┐
                    │ Google Ads  │     │ GPT-4o      │     │ Notion API  │
                    │ PageSpeed   │     │ Vision      │     │ Slack Hook  │
                    │ Firecrawl   │     │ Analysis    │     │ JSON Export │
                    │ Exa Search  │     │             │     │             │
                    └─────────────┘     └─────────────┘     └─────────────┘
```

### 1.3 Trigger Sources

| Trigger       | Method                | Use Case                 |
| ------------- | --------------------- | ------------------------ |
| Manual API    | POST to Edge Function | On-demand analysis       |
| ChatGPT GPT   | GPT Action call       | Conversational interface |
| pg_cron       | Scheduled job         | Weekly automated runs    |
| Slack command | Slash command         | Team-triggered analysis  |

---

## 2. Technology Stack

### 2.1 Core Dependencies

| Package                     | Version | Purpose                                   | License    |
| --------------------------- | ------- | ----------------------------------------- | ---------- |
| `@openai/agents`            | ^0.4.4  | Agent orchestration framework             | MIT        |
| `zod`                       | ^3.24.0 | Schema validation (SDK requires Zod v3.x) | MIT        |
| `puppeteer`                 | ^24.0.0 | Screenshot capture                        | Apache-2.0 |
| `@modelcontextprotocol/sdk` | ^1.4.0  | MCP server/client                         | MIT        |

### 2.2 Runtime Requirements

| Runtime     | Version | Notes                        |
| ----------- | ------- | ---------------------------- |
| **Node.js** | 22+     | Required by @openai/agents   |
| **Bun**     | 1.2+    | Alternative runtime (faster) |
| **Deno**    | 2.0+    | For Edge Functions           |

### 2.3 External Services

| Service            | Purpose                        | API Type   | Auth Method        |
| ------------------ | ------------------------------ | ---------- | ------------------ |
| OpenAI API         | Agent orchestration, GPT-4o    | REST       | Bearer token       |
| Firecrawl          | Web scraping with JS rendering | REST + MCP | API key            |
| PageSpeed Insights | Lighthouse metrics             | REST       | API key (optional) |
| Exa                | Semantic web search            | REST + MCP | API key            |
| Notion             | Task management                | REST + MCP | Integration token  |
| Slack              | Notifications                  | Webhook    | Webhook URL        |

### 2.4 Infrastructure

| Component     | Service                 | Region       |
| ------------- | ----------------------- | ------------ |
| Agent Runtime | Supabase Edge Functions | eu-central-1 |
| Database      | Supabase PostgreSQL     | eu-central-1 |
| Scheduling    | pg_cron                 | N/A          |
| Secrets       | Supabase Secrets        | N/A          |

---

## 3. Agent Specifications

### 3.1 Orchestrator Agent

**Purpose**: Coordinates specialist agents, synthesizes findings, manages workflow.

```typescript
import { Agent } from "@openai/agents";
import { z } from "zod";

export const orchestratorAgent = new Agent({
  name: "Landing Page Optimizer",
  model: "gpt-4o",
  instructions: `You are the lead optimizer coordinating landing page improvements for Volterra's Google Ads campaigns.

## Your Role
Coordinate specialist agents to analyze landing pages and generate actionable improvements.

## Workflow
1. Use Data Collector to gather performance + keyword data for the specified market
2. Identify pages with quality score issues (QS ≤ 7 or LP experience != ABOVE_AVERAGE)
3. Use Page Analyzer for deep content/UX analysis on problematic pages
4. Optionally use Competitor Intel for high-priority keywords (QS ≤ 4, >1000 impressions)
5. Synthesize all findings into prioritized recommendations
6. Create Notion tasks for approved improvements (HIGH priority only)
7. Send Slack alert if critical issues found (3+ HIGH priority items)

## Prioritization Criteria
- HIGH: QS ≤ 4, >1000 impressions, BELOW_AVERAGE landing page experience
- MEDIUM: QS 5-6, >500 impressions, AVERAGE landing page experience
- LOW: QS 7, <500 impressions

## Markets
- Norway (NO): Customer ID YOUR_GOOGLE_ADS_CUSTOMER_ID, Currency NOK
- Sweden (SE): Customer ID YOUR_GOOGLE_ADS_CUSTOMER_ID, Currency SEK

## Output Requirements
- Always include estimated CPC impact when possible
- Reference specific URLs and keywords
- Provide actionable, specific recommendations (not generic advice)
- Group recommendations by landing page URL`,

  handoffs: [dataCollectorAgent, pageAnalyzerAgent, competitorIntelAgent],

  tools: {
    createNotionTask: notionTaskTool,
    sendSlackAlert: slackAlertTool,
  },

  outputType: z.object({
    summary: z.string().describe("Executive summary of findings"),
    market: z.enum(["NO", "SE"]),
    pagesAnalyzed: z.number(),
    recommendations: z.array(
      z.object({
        url: z.string().url(),
        priority: z.enum(["HIGH", "MEDIUM", "LOW"]),
        category: z.enum([
          "CONTENT",
          "UX",
          "PERFORMANCE",
          "TRUST",
          "CTA",
          "TECHNICAL",
        ]),
        issue: z.string(),
        recommendation: z.string(),
        affectedKeywords: z.array(z.string()),
        avgQualityScore: z.number(),
        totalImpressions: z.number(),
        estimatedCpcImpact: z.string().optional(),
        notionTaskId: z.string().optional(),
      }),
    ),
    competitorInsights: z
      .array(
        z.object({
          keyword: z.string(),
          topCompetitor: z.string(),
          insight: z.string(),
          actionableItem: z.string(),
        }),
      )
      .optional(),
    metrics: z.object({
      totalKeywordsAnalyzed: z.number(),
      keywordsWithIssues: z.number(),
      uniqueLandingPages: z.number(),
      highPriorityCount: z.number(),
      mediumPriorityCount: z.number(),
      lowPriorityCount: z.number(),
    }),
  }),
});
```

### 3.2 Data Collector Agent

**Purpose**: Gather raw performance and advertising data for landing pages.

```typescript
export const dataCollectorAgent = new Agent({
  name: "Data Collector",
  model: "gpt-4o-mini",
  instructions: `You collect performance and advertising data for landing pages.

## Your Role
Gather comprehensive data about landing pages and their associated keywords from Google Ads and performance tools.

## Data Collection Steps
1. Fetch Google Ads quality scores for the specified market
2. Filter to keywords with QS ≤ 7 or landing page experience != ABOVE_AVERAGE
3. Get PageSpeed Insights for each unique landing page URL
4. Scrape page content using Firecrawl for content analysis

## Data Requirements
- Include all keyword metrics: QS, impressions, clicks, cost, conversions
- Include all QS components: landing page experience, ad relevance, expected CTR
- Include Core Web Vitals: LCP, CLS, INP, FCP
- Include page content: title, H1, meta description, word count

## Output Format
Return structured data grouped by landing page URL. Never make assumptions about data - only return what you can verify.`,

  tools: {
    getQualityScores: googleAdsMcpTools.get_quality_scores,
    getLandingPageAnalysis: googleAdsMcpTools.get_landing_page_analysis,
    analyzePageSpeed: pageSpeedTool,
    scrapePage: firecrawlMcpTools.firecrawl_scrape,
  },

  outputType: z.object({
    market: z.enum(["NO", "SE"]),
    customerId: z.string(),
    collectedAt: z.string().datetime(),
    landingPages: z.array(
      z.object({
        url: z.string().url(),
        keywords: z.array(
          z.object({
            keyword: z.string(),
            matchType: z.enum(["EXACT", "PHRASE", "BROAD"]),
            qualityScore: z.number().min(1).max(10).nullable(),
            landingPageExperience: z.enum([
              "ABOVE_AVERAGE",
              "AVERAGE",
              "BELOW_AVERAGE",
              "UNKNOWN",
            ]),
            adRelevance: z.enum([
              "ABOVE_AVERAGE",
              "AVERAGE",
              "BELOW_AVERAGE",
              "UNKNOWN",
            ]),
            expectedCtr: z.enum([
              "ABOVE_AVERAGE",
              "AVERAGE",
              "BELOW_AVERAGE",
              "UNKNOWN",
            ]),
            impressions: z.number(),
            clicks: z.number(),
            cost: z.number(),
            conversions: z.number(),
          }),
        ),
        performance: z.object({
          mobile: z
            .object({
              score: z.number().min(0).max(100),
              lcp: z.number().describe("Largest Contentful Paint in ms"),
              cls: z.number().describe("Cumulative Layout Shift"),
              inp: z
                .number()
                .describe("Interaction to Next Paint in ms")
                .optional(),
              fcp: z.number().describe("First Contentful Paint in ms"),
              tbt: z.number().describe("Total Blocking Time in ms"),
            })
            .nullable(),
          desktop: z
            .object({
              score: z.number().min(0).max(100),
              lcp: z.number(),
              cls: z.number(),
              inp: z.number().optional(),
              fcp: z.number(),
              tbt: z.number(),
            })
            .nullable(),
        }),
        content: z
          .object({
            title: z.string(),
            h1: z.string().nullable(),
            metaDescription: z.string().nullable(),
            wordCount: z.number(),
            hasForm: z.boolean(),
            hasPricing: z.boolean(),
            hasReviews: z.boolean(),
            mainTopics: z.array(z.string()),
          })
          .nullable(),
      }),
    ),
    errors: z.array(
      z.object({
        url: z.string(),
        tool: z.string(),
        error: z.string(),
      }),
    ),
  }),
});
```

### 3.3 Page Analyzer Agent

**Purpose**: Deep analysis of page content, structure, and visual presentation.

```typescript
export const pageAnalyzerAgent = new Agent({
  name: "Page Analyzer",
  model: "gpt-4o", // Vision capabilities for screenshot analysis
  instructions: `You are a CRO (Conversion Rate Optimization) expert who analyzes landing pages.

## Your Role
Perform deep analysis of landing page content, UX, and visual presentation to identify improvement opportunities.

## Analysis Framework

### 1. Content-Keyword Alignment
- Does the page content match the search intent of the keywords?
- Are primary keywords present in H1, title, and body content?
- Is the value proposition clear within 5 seconds?

### 2. User Experience
- Is the CTA visible above the fold?
- Is the navigation clear and not overwhelming?
- Does the page load quickly (refer to PageSpeed data)?
- Is the mobile experience optimized?

### 3. Trust Signals
- Are there customer reviews or testimonials?
- Are certifications, awards, or partnerships displayed?
- Is contact information easily accessible?
- Are there security indicators (SSL, trust badges)?

### 4. Conversion Elements
- Is there a clear CTA with action-oriented text?
- Are there multiple conversion paths (form, phone, chat)?
- Is pricing transparent (if applicable)?
- Are benefits clearly communicated?

## Keyword Intent Categories
| Intent | Signals | Page Focus |
|--------|---------|------------|
| Transactional | "kjøp", "pris", "bestill", "tilbud" | Pricing, CTAs, easy checkout |
| Informational | "hvordan", "guide", "hva er" | Educational content, FAQs |
| Comparison | "vs", "beste", "sammenlign" | Comparison tables, reviews |
| Local | City names, "nær meg" | Local trust signals, location info |

## Output Requirements
- Be specific and actionable
- Reference exact elements on the page
- Prioritize by potential impact
- Consider both mobile and desktop`,

  tools: {
    captureScreenshot: screenshotTool,
    scrapePage: firecrawlMcpTools.firecrawl_scrape,
  },

  outputType: z.object({
    url: z.string().url(),
    analyzedAt: z.string().datetime(),
    visualAnalysis: z.object({
      aboveFoldScore: z.number().min(1).max(10),
      ctaVisibility: z.enum(["PROMINENT", "VISIBLE", "HIDDEN", "MISSING"]),
      visualHierarchy: z.enum(["CLEAR", "ADEQUATE", "CONFUSING"]),
      trustSignalsPresent: z.array(z.string()),
      trustSignalsMissing: z.array(z.string()),
      mobileOptimization: z.enum(["GOOD", "NEEDS_WORK", "POOR"]),
    }),
    contentAnalysis: z.object({
      keywordAlignmentScore: z.number().min(1).max(10),
      valuePropositionClarity: z.enum(["CLEAR", "VAGUE", "MISSING"]),
      contentGaps: z.array(
        z.object({
          expectedContent: z.string(),
          reason: z.string(),
          relatedKeywords: z.array(z.string()),
        }),
      ),
      contentStrengths: z.array(z.string()),
    }),
    recommendations: z.array(
      z.object({
        category: z.enum([
          "CONTENT",
          "UX",
          "PERFORMANCE",
          "TRUST",
          "CTA",
          "TECHNICAL",
        ]),
        priority: z.enum(["HIGH", "MEDIUM", "LOW"]),
        issue: z.string(),
        currentState: z.string(),
        recommendation: z.string(),
        expectedImpact: z.string(),
        implementationEffort: z.enum(["LOW", "MEDIUM", "HIGH"]),
      }),
    ),
  }),
});
```

### 3.4 Competitor Intel Agent

**Purpose**: Find and analyze competitor landing pages for the same keywords.

```typescript
export const competitorIntelAgent = new Agent({
  name: "Competitor Intel",
  model: "gpt-4o-mini",
  instructions: `You research competitor landing pages for specific keywords.

## Your Role
Identify what competitors are doing well for high-value keywords and find differentiation opportunities.

## Research Process
1. Search for top-ranking pages (organic + ads) for the target keyword
2. Analyze what competitors do well (content, UX, trust signals)
3. Identify content/features Volterra's page is missing
4. Find differentiation opportunities

## Focus Areas
- Content depth and structure
- Trust signals and social proof
- Pricing presentation
- Unique value propositions
- Technical features (calculators, configurators, etc.)

## Norwegian/Swedish Market Context
- Competitors may include: Hardware Vendor A, Hardware Vendor B, Wallbox, Tesla, local installers
- Consider local language and cultural factors
- Note any market-specific features (e.g., Elbilforeningen partnership)

## Output Requirements
- Focus on actionable competitive insights
- Avoid generic observations
- Prioritize insights that can inform specific page improvements`,

  tools: {
    search: exaMcpTools.search,
    scrapePage: firecrawlMcpTools.firecrawl_scrape,
  },

  outputType: z.object({
    keyword: z.string(),
    searchIntent: z.enum([
      "TRANSACTIONAL",
      "INFORMATIONAL",
      "COMPARISON",
      "LOCAL",
    ]),
    analyzedAt: z.string().datetime(),
    competitors: z.array(
      z.object({
        url: z.string().url(),
        domain: z.string(),
        position: z.enum(["ORGANIC_TOP_3", "ORGANIC_4_10", "PAID_AD"]),
        strengths: z.array(z.string()),
        contentFeatures: z.array(z.string()),
        trustSignals: z.array(z.string()),
        uniqueSellingPoints: z.array(z.string()),
      }),
    ),
    gaps: z.object({
      contentMissing: z.array(z.string()),
      featuresMissing: z.array(z.string()),
      trustSignalsMissing: z.array(z.string()),
    }),
    opportunities: z.array(
      z.object({
        type: z.enum(["CONTENT", "FEATURE", "POSITIONING", "TRUST"]),
        description: z.string(),
        competitorReference: z.string().optional(),
        implementationIdea: z.string(),
      }),
    ),
  }),
});
```

---

## 4. MCP Server Integrations

### 4.1 Overview

| MCP Server | Transport       | Purpose                        | Status             |
| ---------- | --------------- | ------------------------------ | ------------------ |
| Google Ads | Streamable HTTP | Quality scores, keyword data   | **New** (to build) |
| Firecrawl  | Stdio           | Web scraping with JS rendering | Existing           |
| Exa        | Stdio           | Semantic web search            | Existing           |
| Notion     | Stdio           | Task creation                  | Existing           |

### 4.2 Google Ads MCP Server (New)

**Purpose**: Expose existing `gpt-google-ads` Edge Function as an MCP server.

#### Server Configuration

```typescript
// src/mcp/google-ads/server.ts
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const server = new Server(
  {
    name: "google-ads",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  },
);

// Tool definitions
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "get_quality_scores",
      description:
        "Get keyword quality scores with landing page experience ratings",
      inputSchema: {
        type: "object",
        properties: {
          customerId: {
            type: "string",
            description:
              "Google Ads customer ID (e.g., YOUR_GOOGLE_ADS_CUSTOMER_ID for Norway)",
          },
          qualityScoreMax: {
            type: "number",
            description: "Filter to keywords with QS at or below this value",
            default: 10,
          },
          minImpressions: {
            type: "number",
            description: "Minimum impressions threshold",
            default: 100,
          },
          landingPageExperienceFilter: {
            type: "array",
            items: { type: "string" },
            description:
              "Filter by LP experience: ABOVE_AVERAGE, AVERAGE, BELOW_AVERAGE",
          },
          dateRange: {
            type: "string",
            enum: ["LAST_7_DAYS", "LAST_30_DAYS", "LAST_90_DAYS"],
            default: "LAST_30_DAYS",
          },
        },
        required: ["customerId"],
      },
    },
    {
      name: "get_landing_page_analysis",
      description:
        "Get keywords grouped by landing page URL with aggregated metrics",
      inputSchema: {
        type: "object",
        properties: {
          customerId: {
            type: "string",
            description: "Google Ads customer ID",
          },
          minKeywords: {
            type: "number",
            description: "Minimum keywords per landing page",
            default: 2,
          },
          qualityScoreMax: {
            type: "number",
            description:
              "Filter to pages with average QS at or below this value",
            default: 7,
          },
        },
        required: ["customerId"],
      },
    },
  ],
}));

// Tool handlers
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case "get_quality_scores":
      return await handleGetQualityScores(args);
    case "get_landing_page_analysis":
      return await handleGetLandingPageAnalysis(args);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(console.error);
```

#### HTTP Variant (for Edge Functions)

```typescript
// supabase/functions/mcp-google-ads/index.ts
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";

// MCP over HTTP handler
serve(async (req) => {
  if (req.method === "POST") {
    const body = await req.json();

    // Handle MCP JSON-RPC requests
    if (body.method === "tools/list") {
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result: { tools: [...] },
      });
    }

    if (body.method === "tools/call") {
      const result = await handleToolCall(body.params);
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result,
      });
    }
  }

  return new Response("Method not allowed", { status: 405 });
});
```

### 4.3 Firecrawl MCP Configuration

```json
{
  "mcpServers": {
    "firecrawl": {
      "command": "npx",
      "args": ["-y", "firecrawl-mcp"],
      "env": {
        "FIRECRAWL_API_KEY": "${FIRECRAWL_API_KEY}",
        "FIRECRAWL_RETRY_MAX_ATTEMPTS": "3",
        "FIRECRAWL_RETRY_INITIAL_DELAY": "1000"
      }
    }
  }
}
```

**Available Tools**:

| Tool                     | Description                       | Credits     |
| ------------------------ | --------------------------------- | ----------- |
| `firecrawl_scrape`       | Extract content from single URL   | 1           |
| `firecrawl_batch_scrape` | Process multiple URLs             | 1 per URL   |
| `firecrawl_map`          | Discover all URLs on a site       | 1           |
| `firecrawl_search`       | Web search with optional scraping | 1 + content |
| `firecrawl_crawl`        | Async website crawl               | 1 per page  |
| `firecrawl_extract`      | LLM-powered structured extraction | Token-based |

### 4.4 Exa MCP Configuration

```json
{
  "mcpServers": {
    "exa": {
      "command": "npx",
      "args": ["-y", "@anthropic/exa-mcp-server"],
      "env": {
        "EXA_API_KEY": "${EXA_API_KEY}"
      }
    }
  }
}
```

**Available Tools**:

| Tool           | Description               | Parameters                                |
| -------------- | ------------------------- | ----------------------------------------- |
| `search`       | Semantic web search       | query, num_results, type, include_domains |
| `get_contents` | Extract content from URLs | urls, text, highlights                    |
| `find_similar` | Find similar pages        | url, num_results                          |

### 4.5 Notion MCP Configuration

```json
{
  "mcpServers": {
    "notion": {
      "command": "npx",
      "args": ["-y", "@anthropic/notion-mcp-server"],
      "env": {
        "NOTION_API_KEY": "${NOTION_API_KEY}"
      }
    }
  }
}
```

---

## 5. Custom Tools

### 5.1 PageSpeed Insights Tool

```typescript
// src/tools/pagespeed.ts
import { tool } from "@openai/agents";
import { z } from "zod";

export const pageSpeedTool = tool({
  name: "analyze_page_speed",
  description:
    "Get Lighthouse performance metrics and Core Web Vitals for a URL",
  parameters: z.object({
    url: z.string().url().describe("The URL to analyze"),
    strategy: z
      .enum(["mobile", "desktop"])
      .default("mobile")
      .describe("Device type"),
  }),
  execute: async ({ url, strategy }) => {
    const apiKey = process.env.GOOGLE_API_KEY;
    const endpoint =
      "https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed";

    const params = new URLSearchParams({
      url,
      strategy,
      category: "performance",
      ...(apiKey && { key: apiKey }),
    });

    const response = await fetch(`${endpoint}?${params}`);

    if (!response.ok) {
      throw new Error(`PageSpeed API error: ${response.status}`);
    }

    const data = await response.json();
    const lighthouse = data.lighthouseResult;
    const audits = lighthouse.audits;

    return {
      url: data.id,
      strategy,
      fetchedAt: data.analysisUTCTimestamp,
      score: Math.round(lighthouse.categories.performance.score * 100),
      metrics: {
        lcp: audits["largest-contentful-paint"].numericValue,
        cls: audits["cumulative-layout-shift"].numericValue,
        inp: audits["interaction-to-next-paint"]?.numericValue ?? null,
        fcp: audits["first-contentful-paint"].numericValue,
        tbt: audits["total-blocking-time"].numericValue,
        ttfb: audits["server-response-time"]?.numericValue ?? null,
        speedIndex: audits["speed-index"].numericValue,
      },
      diagnostics: {
        lcpElement:
          audits["largest-contentful-paint-element"]?.details?.items?.[0]?.node
            ?.snippet,
        clsElements: audits["layout-shift-elements"]?.details?.items?.map(
          (i: any) => i.node?.snippet,
        ),
        longTasks: audits["long-tasks"]?.details?.items?.length ?? 0,
        totalByteWeight: audits["total-byte-weight"]?.numericValue,
        unusedJavascript:
          audits["unused-javascript"]?.details?.overallSavingsBytes,
        unusedCss: audits["unused-css-rules"]?.details?.overallSavingsBytes,
      },
      opportunities: Object.values(audits)
        .filter(
          (a: any) => a.details?.type === "opportunity" && a.numericValue > 0,
        )
        .map((a: any) => ({
          id: a.id,
          title: a.title,
          savingsMs: a.numericValue,
          savingsBytes: a.details?.overallSavingsBytes,
        }))
        .sort((a: any, b: any) => b.savingsMs - a.savingsMs)
        .slice(0, 5),
    };
  },
});
```

### 5.2 Screenshot Tool

```typescript
// src/tools/screenshot.ts
import { tool } from "@openai/agents";
import { z } from "zod";
import puppeteer, { type Browser } from "puppeteer";

let browserInstance: Browser | null = null;

async function getBrowser(): Promise<Browser> {
  if (!browserInstance) {
    browserInstance = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
  }
  return browserInstance;
}

export const screenshotTool = tool({
  name: "capture_screenshot",
  description: "Capture a screenshot of a webpage for visual analysis",
  parameters: z.object({
    url: z.string().url().describe("The URL to screenshot"),
    fullPage: z
      .boolean()
      .default(false)
      .describe("Capture full page or viewport only"),
    device: z
      .enum(["mobile", "desktop"])
      .default("mobile")
      .describe("Device viewport"),
  }),
  execute: async ({ url, fullPage, device }) => {
    const browser = await getBrowser();
    const page = await browser.newPage();

    try {
      // Set viewport based on device
      if (device === "mobile") {
        await page.setViewport({ width: 390, height: 844 }); // iPhone 14 Pro
        await page.setUserAgent(
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        );
      } else {
        await page.setViewport({ width: 1920, height: 1080 });
      }

      // Navigate and wait for network idle
      await page.goto(url, {
        waitUntil: "networkidle0",
        timeout: 30000,
      });

      // Wait for any lazy-loaded content
      await page.evaluate(() => new Promise((r) => setTimeout(r, 1000)));

      // Capture screenshot
      const screenshot = await page.screenshot({
        encoding: "base64",
        fullPage,
        type: "webp",
        quality: 80,
      });

      return {
        imageBase64: screenshot,
        mimeType: "image/webp",
        device,
        viewport:
          device === "mobile"
            ? { width: 390, height: 844 }
            : { width: 1920, height: 1080 },
        capturedAt: new Date().toISOString(),
      };
    } finally {
      await page.close();
    }
  },
});

// Cleanup function for graceful shutdown
export async function closeBrowser() {
  if (browserInstance) {
    await browserInstance.close();
    browserInstance = null;
  }
}
```

### 5.3 Notion Task Tool

```typescript
// src/tools/notion-task.ts
import { tool } from "@openai/agents";
import { z } from "zod";

const NOTION_DATABASE_ID = "2f558b6aaccb809e9c0bc77af43dc682"; // Landing Page Improvement board

export const notionTaskTool = tool({
  name: "create_notion_task",
  description: "Create a task in the Landing Page Improvement Notion board",
  parameters: z.object({
    title: z.string().describe("Task title"),
    url: z.string().url().describe("Landing page URL"),
    priority: z.enum(["HIGH", "MEDIUM", "LOW"]),
    category: z.enum([
      "CONTENT",
      "UX",
      "PERFORMANCE",
      "TRUST",
      "CTA",
      "TECHNICAL",
    ]),
    description: z.string().describe("Detailed task description"),
    affectedKeywords: z
      .array(z.string())
      .describe("Keywords affected by this issue"),
    estimatedImpact: z
      .string()
      .describe("Expected impact on Quality Score/CPC"),
  }),
  execute: async ({
    title,
    url,
    priority,
    category,
    description,
    affectedKeywords,
    estimatedImpact,
  }) => {
    const notionApiKey = process.env.NOTION_API_KEY;

    if (!notionApiKey) {
      throw new Error("NOTION_API_KEY not configured");
    }

    const response = await fetch("https://api.notion.com/v1/pages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        "Content-Type": "application/json",
        "Notion-Version": "2022-06-28",
      },
      body: JSON.stringify({
        parent: { database_id: NOTION_DATABASE_ID },
        properties: {
          Name: {
            title: [{ text: { content: title } }],
          },
          URL: {
            url: url,
          },
          Priority: {
            select: { name: priority },
          },
          Category: {
            select: { name: category },
          },
          Status: {
            status: { name: "Not started" },
          },
          Keywords: {
            rich_text: [{ text: { content: affectedKeywords.join(", ") } }],
          },
          "Expected Impact": {
            rich_text: [{ text: { content: estimatedImpact } }],
          },
        },
        children: [
          {
            object: "block",
            type: "heading_2",
            heading_2: {
              rich_text: [{ text: { content: "Issue Description" } }],
            },
          },
          {
            object: "block",
            type: "paragraph",
            paragraph: {
              rich_text: [{ text: { content: description } }],
            },
          },
          {
            object: "block",
            type: "heading_2",
            heading_2: {
              rich_text: [{ text: { content: "Affected Keywords" } }],
            },
          },
          {
            object: "block",
            type: "bulleted_list_item",
            bulleted_list_item: {
              rich_text: affectedKeywords.map((kw) => ({
                text: { content: `${kw}\n` },
              })),
            },
          },
        ],
      }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(`Notion API error: ${JSON.stringify(error)}`);
    }

    const page = await response.json();

    return {
      taskId: page.id,
      url: page.url,
      title,
      createdAt: page.created_time,
    };
  },
});
```

### 5.4 Slack Alert Tool

```typescript
// src/tools/slack-alert.ts
import { tool } from "@openai/agents";
import { z } from "zod";

export const slackAlertTool = tool({
  name: "send_slack_alert",
  description: "Send an alert to the #marketing-alerts Slack channel",
  parameters: z.object({
    title: z.string().describe("Alert title"),
    message: z.string().describe("Alert message"),
    severity: z.enum(["INFO", "WARNING", "CRITICAL"]),
    landingPages: z
      .array(
        z.object({
          url: z.string(),
          issue: z.string(),
          priority: z.string(),
        }),
      )
      .optional(),
    notionBoardUrl: z.string().optional(),
  }),
  execute: async ({
    title,
    message,
    severity,
    landingPages,
    notionBoardUrl,
  }) => {
    const webhookUrl = process.env.SLACK_WEBHOOK_URL;

    if (!webhookUrl) {
      throw new Error("SLACK_WEBHOOK_URL not configured");
    }

    const colorMap = {
      INFO: "#36a64f",
      WARNING: "#ffc107",
      CRITICAL: "#dc3545",
    };

    const blocks: any[] = [
      {
        type: "header",
        text: {
          type: "plain_text",
          text: `${severity === "CRITICAL" ? "🚨" : severity === "WARNING" ? "⚠️" : "ℹ️"} ${title}`,
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: message,
        },
      },
    ];

    if (landingPages && landingPages.length > 0) {
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text:
            "*Affected Pages:*\n" +
            landingPages
              .map(
                (lp) =>
                  `• <${lp.url}|${new URL(lp.url).pathname}> - ${lp.issue} (${lp.priority})`,
              )
              .join("\n"),
        },
      });
    }

    if (notionBoardUrl) {
      blocks.push({
        type: "actions",
        elements: [
          {
            type: "button",
            text: {
              type: "plain_text",
              text: "View in Notion",
            },
            url: notionBoardUrl,
          },
        ],
      });
    }

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attachments: [
          {
            color: colorMap[severity],
            blocks,
          },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`Slack webhook error: ${response.status}`);
    }

    return {
      sent: true,
      channel: "#marketing-alerts",
      timestamp: new Date().toISOString(),
    };
  },
});
```

---

## 6. Data Models

### 6.1 Database Schema

```sql
-- Schema: lp_optimizer
CREATE SCHEMA IF NOT EXISTS lp_optimizer;
SET search_path TO lp_optimizer, extensions, public;

-- Analysis runs table
CREATE TABLE analysis_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  market TEXT NOT NULL CHECK (market IN ('NO', 'SE')),
  trigger_source TEXT NOT NULL CHECK (trigger_source IN ('MANUAL', 'CRON', 'GPT', 'SLACK')),
  status TEXT NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,

  -- Metrics
  pages_analyzed INTEGER,
  keywords_analyzed INTEGER,
  high_priority_count INTEGER,
  medium_priority_count INTEGER,
  low_priority_count INTEGER,

  -- Costs
  openai_tokens_used INTEGER,
  firecrawl_credits_used INTEGER,
  total_cost_usd DECIMAL(10, 4),

  -- Results
  summary TEXT,
  error_message TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Recommendations table
CREATE TABLE recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,

  url TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('HIGH', 'MEDIUM', 'LOW')),
  category TEXT NOT NULL CHECK (category IN ('CONTENT', 'UX', 'PERFORMANCE', 'TRUST', 'CTA', 'TECHNICAL')),
  issue TEXT NOT NULL,
  recommendation TEXT NOT NULL,

  -- Keyword data
  affected_keywords JSONB NOT NULL DEFAULT '[]',
  avg_quality_score DECIMAL(3, 1),
  total_impressions INTEGER,

  -- Impact
  estimated_cpc_impact TEXT,
  implementation_effort TEXT CHECK (implementation_effort IN ('LOW', 'MEDIUM', 'HIGH')),

  -- Actions
  notion_task_id TEXT,
  notion_task_url TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Landing page snapshots
CREATE TABLE landing_page_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,

  url TEXT NOT NULL,

  -- Performance metrics
  pagespeed_mobile INTEGER,
  pagespeed_desktop INTEGER,
  lcp_mobile DECIMAL(10, 2),
  cls_mobile DECIMAL(6, 4),
  inp_mobile INTEGER,

  -- Content analysis
  title TEXT,
  h1 TEXT,
  meta_description TEXT,
  word_count INTEGER,
  has_form BOOLEAN,
  has_pricing BOOLEAN,
  has_reviews BOOLEAN,

  -- Screenshots (stored as base64 or URL)
  screenshot_mobile TEXT,
  screenshot_desktop TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Competitor intel
CREATE TABLE competitor_insights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,

  keyword TEXT NOT NULL,
  search_intent TEXT NOT NULL,

  -- Competitor data
  competitor_url TEXT NOT NULL,
  competitor_domain TEXT NOT NULL,
  position TEXT,
  strengths JSONB,

  -- Gaps identified
  content_gaps JSONB,
  feature_gaps JSONB,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_analysis_runs_market ON analysis_runs(market);
CREATE INDEX idx_analysis_runs_status ON analysis_runs(status);
CREATE INDEX idx_analysis_runs_started_at ON analysis_runs(started_at DESC);
CREATE INDEX idx_recommendations_run_id ON recommendations(run_id);
CREATE INDEX idx_recommendations_priority ON recommendations(priority);
CREATE INDEX idx_recommendations_url ON recommendations(url);
CREATE INDEX idx_landing_page_snapshots_run_id ON landing_page_snapshots(run_id);
CREATE INDEX idx_competitor_insights_run_id ON competitor_insights(run_id);
```

### 6.2 TypeScript Types

```typescript
// src/types/index.ts
import { z } from "zod";

// Market configuration
export const MarketSchema = z.enum(["NO", "SE"]);
export type Market = z.infer<typeof MarketSchema>;

export const MARKET_CONFIG: Record<
  Market,
  { customerId: string; currency: string }
> = {
  NO: { customerId: "YOUR_GOOGLE_ADS_CUSTOMER_ID", currency: "NOK" },
  SE: { customerId: "YOUR_GOOGLE_ADS_CUSTOMER_ID", currency: "SEK" },
};

// Analysis request
export const AnalysisRequestSchema = z.object({
  market: MarketSchema,
  triggerSource: z.enum(["MANUAL", "CRON", "GPT", "SLACK"]),
  options: z
    .object({
      qualityScoreMax: z.number().min(1).max(10).default(7),
      minImpressions: z.number().min(0).default(100),
      includeCompetitorAnalysis: z.boolean().default(false),
      maxPagesToAnalyze: z.number().min(1).max(50).default(10),
      createNotionTasks: z.boolean().default(true),
      sendSlackAlerts: z.boolean().default(true),
    })
    .optional(),
});
export type AnalysisRequest = z.infer<typeof AnalysisRequestSchema>;

// Analysis response
export const AnalysisResponseSchema = z.object({
  runId: z.string().uuid(),
  market: MarketSchema,
  status: z.enum(["COMPLETED", "FAILED"]),
  summary: z.string(),
  metrics: z.object({
    pagesAnalyzed: z.number(),
    keywordsAnalyzed: z.number(),
    highPriorityCount: z.number(),
    mediumPriorityCount: z.number(),
    lowPriorityCount: z.number(),
    executionTimeMs: z.number(),
  }),
  recommendations: z.array(
    z.object({
      url: z.string().url(),
      priority: z.enum(["HIGH", "MEDIUM", "LOW"]),
      category: z.string(),
      issue: z.string(),
      recommendation: z.string(),
      affectedKeywords: z.array(z.string()),
      notionTaskUrl: z.string().optional(),
    }),
  ),
  costs: z.object({
    openaiTokens: z.number(),
    firecrawlCredits: z.number(),
    estimatedCostUsd: z.number(),
  }),
  errors: z.array(
    z.object({
      component: z.string(),
      message: z.string(),
    }),
  ),
});
export type AnalysisResponse = z.infer<typeof AnalysisResponseSchema>;
```

---

## 7. Execution Flows

### 7.1 On-Demand Analysis Flow

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                          ON-DEMAND ANALYSIS FLOW                            │
└─────────────────────────────────────────────────────────────────────────────┘

User Request (API/GPT/Slack)
         │
         ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 1. VALIDATION & INITIALIZATION                                              │
│    • Validate request parameters                                            │
│    • Create analysis_run record (status: RUNNING)                           │
│    • Initialize agent context                                               │
└─────────────────────────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 2. DATA COLLECTION (Data Collector Agent)                                   │
│    • Fetch quality scores from Google Ads MCP                               │
│    • Filter keywords: QS ≤ 7 OR LP experience != ABOVE_AVERAGE              │
│    • Group by landing page URL                                              │
│    • Run PageSpeed Insights on each unique URL (parallel)                   │
│    • Scrape page content via Firecrawl (parallel, max 10 concurrent)        │
└─────────────────────────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 3. PAGE ANALYSIS (Page Analyzer Agent)                                      │
│    • For each page with issues:                                             │
│      - Capture screenshot (mobile + desktop if HIGH priority)               │
│      - Analyze content-keyword alignment                                    │
│      - Evaluate UX and CTA visibility                                       │
│      - Check trust signals                                                  │
│      - Generate specific recommendations                                    │
└─────────────────────────────────────────────────────────────────────────────┘
         │
         ▼ (Optional, if includeCompetitorAnalysis=true)
┌─────────────────────────────────────────────────────────────────────────────┐
│ 4. COMPETITOR ANALYSIS (Competitor Intel Agent)                             │
│    • For HIGH priority keywords (QS ≤ 4, >1000 impressions):                │
│      - Search for top competitors via Exa                                   │
│      - Scrape competitor pages                                              │
│      - Identify content/feature gaps                                        │
│      - Generate differentiation opportunities                               │
└─────────────────────────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 5. SYNTHESIS & PRIORITIZATION (Orchestrator Agent)                          │
│    • Aggregate all findings                                                 │
│    • Apply prioritization rules                                             │
│    • Group recommendations by impact                                        │
│    • Calculate estimated CPC impact                                         │
└─────────────────────────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 6. ACTIONS                                                                  │
│    • Create Notion tasks for HIGH priority items                            │
│    • Send Slack alert if 3+ HIGH priority issues                            │
│    • Save results to database                                               │
│    • Update analysis_run record (status: COMPLETED)                         │
└─────────────────────────────────────────────────────────────────────────────┘
         │
         ▼
Return AnalysisResponse
```

### 7.2 Scheduled Weekly Analysis Flow

```sql
-- pg_cron job definition
SELECT cron.schedule(
  'weekly-lp-optimizer-no',
  '0 8 * * 1', -- Monday 8 AM UTC (9 AM CET)
  $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/lp-optimizer',
    headers := jsonb_build_object(
      'X-Cron-Token', current_setting('app.settings.cron_secret'),
      'Content-Type', 'application/json'
    ),
    body := jsonb_build_object(
      'market', 'NO',
      'triggerSource', 'CRON',
      'options', jsonb_build_object(
        'qualityScoreMax', 7,
        'minImpressions', 500,
        'includeCompetitorAnalysis', true,
        'maxPagesToAnalyze', 20,
        'createNotionTasks', true,
        'sendSlackAlerts', true
      )
    )
  )
  $$
);

SELECT cron.schedule(
  'weekly-lp-optimizer-se',
  '0 9 * * 1', -- Monday 9 AM UTC (10 AM CET)
  $$
  SELECT net.http_post(
    url := 'https://your-project.supabase.co/functions/v1/lp-optimizer',
    headers := jsonb_build_object(
      'X-Cron-Token', current_setting('app.settings.cron_secret'),
      'Content-Type', 'application/json'
    ),
    body := jsonb_build_object(
      'market', 'SE',
      'triggerSource', 'CRON',
      'options', jsonb_build_object(
        'qualityScoreMax', 7,
        'minImpressions', 500,
        'includeCompetitorAnalysis', true,
        'maxPagesToAnalyze', 20,
        'createNotionTasks', true,
        'sendSlackAlerts', true
      )
    )
  )
  $$
);
```

---

## 8. API Contracts

### 8.1 Edge Function: `lp-optimizer`

**Endpoint**: `POST /functions/v1/lp-optimizer`

**Authentication**:

- `X-Cron-Token` for scheduled jobs
- `X-API-Key` for manual/GPT calls
- Bearer token with Supabase anon key

**Request**:

```typescript
interface LPOptimizerRequest {
  market: "NO" | "SE";
  triggerSource: "MANUAL" | "CRON" | "GPT" | "SLACK";
  options?: {
    qualityScoreMax?: number; // Default: 7
    minImpressions?: number; // Default: 100
    includeCompetitorAnalysis?: boolean; // Default: false
    maxPagesToAnalyze?: number; // Default: 10
    createNotionTasks?: boolean; // Default: true
    sendSlackAlerts?: boolean; // Default: true
  };
}
```

**Response**:

```typescript
interface LPOptimizerResponse {
  runId: string;
  market: "NO" | "SE";
  status: "COMPLETED" | "FAILED";
  summary: string;
  metrics: {
    pagesAnalyzed: number;
    keywordsAnalyzed: number;
    highPriorityCount: number;
    mediumPriorityCount: number;
    lowPriorityCount: number;
    executionTimeMs: number;
  };
  recommendations: Array<{
    url: string;
    priority: "HIGH" | "MEDIUM" | "LOW";
    category: string;
    issue: string;
    recommendation: string;
    affectedKeywords: string[];
    notionTaskUrl?: string;
  }>;
  costs: {
    openaiTokens: number;
    firecrawlCredits: number;
    estimatedCostUsd: number;
  };
  errors: Array<{
    component: string;
    message: string;
  }>;
}
```

### 8.2 GPT Action Schema

```yaml
openapi: 3.1.0
info:
  title: Landing Page Optimizer API
  version: 1.0.0
  description: Analyze landing pages and generate optimization recommendations

servers:
  - url: https://your-project.supabase.co/functions/v1

paths:
  /lp-optimizer:
    post:
      operationId: analyzeLandingPages
      summary: Analyze landing pages for a Google Ads market
      description: |
        Analyzes landing pages with quality score issues, identifies improvement opportunities,
        and optionally creates tasks in Notion.
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required:
                - market
              properties:
                market:
                  type: string
                  enum: [NO, SE]
                  description: Market to analyze (NO=Norway, SE=Sweden)
                options:
                  type: object
                  properties:
                    qualityScoreMax:
                      type: integer
                      minimum: 1
                      maximum: 10
                      default: 7
                      description: Filter keywords with QS at or below this value
                    minImpressions:
                      type: integer
                      minimum: 0
                      default: 100
                      description: Minimum impressions threshold
                    includeCompetitorAnalysis:
                      type: boolean
                      default: false
                      description: Include competitor research for high-priority keywords
                    maxPagesToAnalyze:
                      type: integer
                      minimum: 1
                      maximum: 50
                      default: 10
                      description: Maximum number of landing pages to analyze in detail
      responses:
        "200":
          description: Analysis completed successfully
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/AnalysisResponse"
        "400":
          description: Invalid request parameters
        "500":
          description: Analysis failed

components:
  schemas:
    AnalysisResponse:
      type: object
      properties:
        runId:
          type: string
          format: uuid
        market:
          type: string
          enum: [NO, SE]
        status:
          type: string
          enum: [COMPLETED, FAILED]
        summary:
          type: string
          description: Executive summary of findings
        metrics:
          type: object
          properties:
            pagesAnalyzed:
              type: integer
            keywordsAnalyzed:
              type: integer
            highPriorityCount:
              type: integer
            mediumPriorityCount:
              type: integer
            lowPriorityCount:
              type: integer
        recommendations:
          type: array
          items:
            type: object
            properties:
              url:
                type: string
                format: uri
              priority:
                type: string
                enum: [HIGH, MEDIUM, LOW]
              category:
                type: string
              issue:
                type: string
              recommendation:
                type: string
              affectedKeywords:
                type: array
                items:
                  type: string
              notionTaskUrl:
                type: string
                format: uri

  securitySchemes:
    ApiKeyAuth:
      type: apiKey
      in: header
      name: X-API-Key

security:
  - ApiKeyAuth: []
```

---

## 9. Infrastructure

### 9.1 Project Structure

```
landing-page-optimizer/
├── src/
│   ├── agents/
│   │   ├── index.ts              # Agent exports
│   │   ├── orchestrator.ts       # Main coordinator agent
│   │   ├── data-collector.ts     # Data gathering agent
│   │   ├── page-analyzer.ts      # Content/UX analysis agent
│   │   └── competitor-intel.ts   # Competitor research agent
│   │
│   ├── tools/
│   │   ├── index.ts              # Tool exports
│   │   ├── pagespeed.ts          # PageSpeed Insights API
│   │   ├── screenshot.ts         # Puppeteer screenshots
│   │   ├── notion-task.ts        # Notion task creation
│   │   └── slack-alert.ts        # Slack notifications
│   │
│   ├── mcp/
│   │   ├── google-ads/
│   │   │   ├── server.ts         # MCP server implementation
│   │   │   └── handlers.ts       # Tool handlers
│   │   └── config.ts             # MCP server connections
│   │
│   ├── db/
│   │   ├── client.ts             # Supabase client
│   │   ├── queries.ts            # Database queries
│   │   └── types.ts              # Generated types
│   │
│   ├── types/
│   │   ├── index.ts              # Shared types
│   │   ├── schemas.ts            # Zod schemas
│   │   └── market.ts             # Market configuration
│   │
│   └── index.ts                  # Main entry point
│
├── supabase/
│   ├── functions/
│   │   ├── lp-optimizer/
│   │   │   ├── index.ts          # Main Edge Function
│   │   │   └── deno.json         # Deno config
│   │   └── _shared/
│   │       ├── cors.ts
│   │       └── auth.ts
│   │
│   └── migrations/
│       └── 0001_lp_optimizer_schema.sql
│
├── tests/
│   ├── agents/
│   │   ├── orchestrator.test.ts
│   │   ├── data-collector.test.ts
│   │   └── page-analyzer.test.ts
│   ├── tools/
│   │   ├── pagespeed.test.ts
│   │   └── screenshot.test.ts
│   └── integration/
│       └── full-flow.test.ts
│
├── scripts/
│   ├── setup-mcp.ts              # MCP server setup
│   └── deploy.sh                 # Deployment script
│
├── docs/
│   ├── specs/
│   │   └── landing-page-optimizer-spec.md  # This file
│   └── gpt-instructions/
│       └── lp-optimizer-instructions.md    # GPT system prompt
│
├── package.json
├── tsconfig.json
├── vitest.config.ts
└── CLAUDE.md
```

### 9.2 Environment Variables

```bash
# .env.example

# OpenAI
OPENAI_API_KEY=sk-...

# Firecrawl
FIRECRAWL_API_KEY=fc-...

# Google APIs
GOOGLE_API_KEY=AIza...            # For PageSpeed Insights (optional, increases quota)

# Exa
EXA_API_KEY=...

# Notion
NOTION_API_KEY=secret_...
NOTION_DATABASE_ID=2f558b6aaccb809e9c0bc77af43dc682

# Slack
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...

# Supabase (auto-injected in Edge Functions)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=...

# Security
CRON_SHARED_SECRET=...
LP_OPTIMIZER_API_KEY=...

# Google Ads (for MCP server)
GOOGLE_ADS_DEVELOPER_TOKEN=...
GOOGLE_ADS_CLIENT_ID=...
GOOGLE_ADS_CLIENT_SECRET=...
GOOGLE_ADS_REFRESH_TOKEN=...
GOOGLE_ADS_LOGIN_CUSTOMER_ID=...
```

### 9.3 Deployment

```bash
#!/bin/bash
# scripts/deploy.sh

set -e

echo "Deploying Landing Page Optimizer..."

# 1. Deploy database migrations
echo "Applying migrations..."
supabase db push --project-ref your-supabase-project-id

# 2. Set secrets
echo "Setting secrets..."
supabase secrets set \
  OPENAI_API_KEY="$OPENAI_API_KEY" \
  FIRECRAWL_API_KEY="$FIRECRAWL_API_KEY" \
  EXA_API_KEY="$EXA_API_KEY" \
  NOTION_API_KEY="$NOTION_API_KEY" \
  SLACK_WEBHOOK_URL="$SLACK_WEBHOOK_URL" \
  CRON_SHARED_SECRET="$CRON_SHARED_SECRET" \
  LP_OPTIMIZER_API_KEY="$LP_OPTIMIZER_API_KEY" \
  --project-ref your-supabase-project-id

# 3. Deploy Edge Function (--no-verify-jwt for cron calls)
echo "Deploying Edge Function..."
supabase functions deploy lp-optimizer \
  --project-ref your-supabase-project-id \
  --no-verify-jwt

echo "Deployment complete!"
```

---

## 10. Security & Authentication

### 10.1 Authentication Methods

| Caller        | Auth Method     | Header                               |
| ------------- | --------------- | ------------------------------------ |
| pg_cron       | Shared secret   | `X-Cron-Token: <CRON_SHARED_SECRET>` |
| ChatGPT GPT   | API key         | `X-API-Key: <LP_OPTIMIZER_API_KEY>`  |
| Manual API    | API key         | `X-API-Key: <LP_OPTIMIZER_API_KEY>`  |
| Slack command | Slack signature | `X-Slack-Signature`                  |

### 10.2 Auth Implementation

```typescript
// supabase/functions/_shared/auth.ts
import { timingSafeEqual } from "https://deno.land/std@0.177.0/crypto/timing_safe_equal.ts";

export interface AuthResult {
  authenticated: boolean;
  source: "CRON" | "API_KEY" | "SLACK" | "UNKNOWN";
  error?: string;
}

export function authenticateRequest(req: Request): AuthResult {
  // Check cron token first
  const cronToken = req.headers.get("X-Cron-Token");
  if (cronToken) {
    const expected = Deno.env.get("CRON_SHARED_SECRET");
    if (expected && safeCompare(cronToken, expected)) {
      return { authenticated: true, source: "CRON" };
    }
    return {
      authenticated: false,
      source: "CRON",
      error: "Invalid cron token",
    };
  }

  // Check API key
  const apiKey = req.headers.get("X-API-Key");
  if (apiKey) {
    const expected = Deno.env.get("LP_OPTIMIZER_API_KEY");
    if (expected && safeCompare(apiKey, expected)) {
      return { authenticated: true, source: "API_KEY" };
    }
    return {
      authenticated: false,
      source: "API_KEY",
      error: "Invalid API key",
    };
  }

  // Check Slack signature
  const slackSignature = req.headers.get("X-Slack-Signature");
  if (slackSignature) {
    // Slack signature verification logic
    // ...
    return { authenticated: true, source: "SLACK" };
  }

  return {
    authenticated: false,
    source: "UNKNOWN",
    error: "No authentication provided",
  };
}

function safeCompare(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);

  if (aBytes.length !== bBytes.length) {
    return false;
  }

  return timingSafeEqual(aBytes, bBytes);
}
```

### 10.3 API Key Management

| Key                    | Purpose                | Rotation           |
| ---------------------- | ---------------------- | ------------------ |
| `LP_OPTIMIZER_API_KEY` | External API access    | Quarterly          |
| `CRON_SHARED_SECRET`   | pg_cron authentication | Annually           |
| `OPENAI_API_KEY`       | Agent orchestration    | As needed          |
| `FIRECRAWL_API_KEY`    | Web scraping           | Per Firecrawl plan |
| `EXA_API_KEY`          | Web search             | Per Exa plan       |
| `NOTION_API_KEY`       | Task creation          | As needed          |

---

## 11. Cost Analysis

### 11.1 Per-Analysis Cost Breakdown

| Component                 | Unit Cost                       | Typical Usage   | Cost per Run |
| ------------------------- | ------------------------------- | --------------- | ------------ |
| **OpenAI GPT-4o**         | $2.50/1M input, $10/1M output   | ~50K tokens     | ~$0.30       |
| **OpenAI GPT-4o-mini**    | $0.15/1M input, $0.60/1M output | ~30K tokens     | ~$0.03       |
| **Firecrawl scraping**    | $0.005/credit                   | ~20 pages       | ~$0.10       |
| **PageSpeed Insights**    | Free                            | ~20 pages       | $0.00        |
| **Exa search**            | ~$0.01/search                   | ~5 searches     | ~$0.05       |
| **Puppeteer screenshots** | ~$0.01/screenshot               | ~10 screenshots | ~$0.10       |
| **Total per run**         |                                 |                 | **~$0.58**   |

### 11.2 Monthly Cost Projection

| Scenario                       | Runs/Month | Monthly Cost |
| ------------------------------ | ---------- | ------------ |
| **Minimal** (weekly, NO only)  | 4          | ~$2.32       |
| **Standard** (weekly, NO + SE) | 8          | ~$4.64       |
| **Active** (weekly + ad-hoc)   | 20         | ~$11.60      |
| **Heavy** (daily + ad-hoc)     | 60         | ~$34.80      |

### 11.3 Service Subscriptions

| Service         | Plan          | Monthly Cost | Included       |
| --------------- | ------------- | ------------ | -------------- |
| **Firecrawl**   | Hobby         | $16          | 3,000 credits  |
| **Exa**         | Starter       | $49          | 1,000 searches |
| **OpenAI**      | Pay-as-you-go | ~$20-50      | N/A            |
| **Supabase**    | Existing      | $0           | N/A            |
| **Total fixed** |               | **~$65-115** |                |

---

## 12. Implementation Phases

### Phase 1: Core Framework (Week 1-2)

**Goal**: Basic agent infrastructure with Google Ads data collection.

**Deliverables**:

- [ ] Project scaffolding and dependencies
- [ ] Google Ads MCP server (wrap existing Edge Function)
- [ ] Data Collector agent with quality scores fetching
- [ ] Basic Orchestrator agent
- [ ] Database schema and migrations
- [ ] Edge Function skeleton

**Success Criteria**:

- Can fetch quality scores for a market via agent
- Data stored in database

### Phase 2: Page Analysis (Week 3-4)

**Goal**: Deep landing page analysis with performance and content evaluation.

**Deliverables**:

- [ ] PageSpeed Insights tool
- [ ] Firecrawl MCP integration
- [ ] Screenshot tool with Puppeteer
- [ ] Page Analyzer agent
- [ ] Recommendation generation

**Success Criteria**:

- Can analyze a landing page and generate specific recommendations
- Recommendations include performance, content, and UX insights

### Phase 3: Actions & Notifications (Week 5)

**Goal**: Automated task creation and alerting.

**Deliverables**:

- [ ] Notion task creation tool
- [ ] Slack alert tool
- [ ] Priority-based action triggers
- [ ] API endpoint completion

**Success Criteria**:

- HIGH priority issues automatically create Notion tasks
- Slack alerts sent when critical issues detected

### Phase 4: Competitor Intelligence (Week 6)

**Goal**: Add competitor analysis capabilities.

**Deliverables**:

- [ ] Exa MCP integration
- [ ] Competitor Intel agent
- [ ] Gap analysis logic
- [ ] Opportunity recommendations

**Success Criteria**:

- Can identify top competitors for a keyword
- Generates actionable competitive insights

### Phase 5: Scheduling & GPT Integration (Week 7)

**Goal**: Automated weekly runs and ChatGPT integration.

**Deliverables**:

- [ ] pg_cron job setup
- [ ] GPT Action OpenAPI schema
- [ ] GPT system instructions
- [ ] Weekly report format

**Success Criteria**:

- Weekly analysis runs automatically
- Can trigger analysis from ChatGPT

### Phase 6: Optimization & Monitoring (Week 8)

**Goal**: Performance optimization and observability.

**Deliverables**:

- [ ] Parallel execution optimization
- [ ] Cost tracking
- [ ] Error handling improvements
- [ ] Monitoring dashboard

**Success Criteria**:

- Analysis completes in < 5 minutes
- Costs tracked per run
- Errors logged with context

---

## 13. Testing Strategy

### 13.1 Unit Tests

```typescript
// tests/tools/pagespeed.test.ts
import { describe, it, expect, vi } from "vitest";
import { pageSpeedTool } from "../../src/tools/pagespeed";

describe("PageSpeed Tool", () => {
  it("should fetch and parse PageSpeed data", async () => {
    const mockResponse = {
      id: "https://volterra.example.com/ladeboks",
      lighthouseResult: {
        categories: { performance: { score: 0.85 } },
        audits: {
          "largest-contentful-paint": { numericValue: 2500 },
          "cumulative-layout-shift": { numericValue: 0.05 },
          // ...
        },
      },
    };

    vi.spyOn(global, "fetch").mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(mockResponse),
    } as Response);

    const result = await pageSpeedTool.execute({
      url: "https://volterra.example.com/ladeboks",
      strategy: "mobile",
    });

    expect(result.score).toBe(85);
    expect(result.metrics.lcp).toBe(2500);
  });
});
```

### 13.2 Integration Tests

```typescript
// tests/integration/full-flow.test.ts
import { describe, it, expect, beforeAll } from "vitest";
import { run } from "@openai/agents";
import { orchestratorAgent } from "../../src/agents";

describe("Full Analysis Flow", () => {
  beforeAll(() => {
    // Set up test environment
  });

  it("should complete analysis for Norway market", async () => {
    const result = await run(orchestratorAgent, {
      messages: [
        {
          role: "user",
          content: "Analyze landing pages for Norway with QS <= 5",
        },
      ],
    });

    expect(result.finalOutput).toBeDefined();
    expect(result.finalOutput.market).toBe("NO");
    expect(result.finalOutput.recommendations).toBeInstanceOf(Array);
  }, 120000); // 2 minute timeout
});
```

### 13.3 Test Data

```typescript
// tests/fixtures/google-ads-data.ts
export const mockQualityScoresData = {
  customerId: "YOUR_GOOGLE_ADS_CUSTOMER_ID",
  keywords: [
    {
      keyword: "ladeboks pris",
      matchType: "EXACT",
      qualityScore: 4,
      landingPageExperience: "BELOW_AVERAGE",
      adRelevance: "AVERAGE",
      expectedCtr: "AVERAGE",
      impressions: 2500,
      clicks: 125,
      cost: 1250.0,
      conversions: 8,
      finalUrl: "https://volterra.example.com/ladeboks",
    },
    // More mock data...
  ],
};
```

---

## Appendices

### A. Reference Documentation

| Resource                  | URL                                                              |
| ------------------------- | ---------------------------------------------------------------- |
| OpenAI Agents SDK         | https://openai.github.io/openai-agents-js/                       |
| OpenAI Agents SDK - Tools | https://openai.github.io/openai-agents-js/guides/tools/          |
| OpenAI Agents SDK - MCP   | https://openai.github.io/openai-agents-js/guides/mcp/            |
| MCP Protocol Spec         | https://modelcontextprotocol.io/docs                             |
| Firecrawl MCP Server      | https://docs.firecrawl.dev/mcp-server                            |
| Firecrawl Pricing         | https://www.firecrawl.dev/pricing                                |
| PageSpeed Insights API    | https://developers.google.com/speed/docs/insights/v5/get-started |
| Exa API                   | https://docs.exa.ai/                                             |
| Notion API                | https://developers.notion.com/reference                          |
| Puppeteer API             | https://pptr.dev/                                                |

### B. Related Documents

| Document                    | Path                                                      |
| --------------------------- | --------------------------------------------------------- |
| GPT Platform CLAUDE.md      | `./CLAUDE.md`                                             |
| Google Ads GPT Instructions | `docs/gpt-instructions/google-ads-instructions.md`        |
| Notion LP Improvement Board | https://notion.so/your-workspace/Landing-page-Improvement |

### C. Glossary

| Term | Definition                                 |
| ---- | ------------------------------------------ |
| QS   | Quality Score - Google Ads metric (1-10)   |
| LP   | Landing Page                               |
| CRO  | Conversion Rate Optimization               |
| LCP  | Largest Contentful Paint - Core Web Vital  |
| CLS  | Cumulative Layout Shift - Core Web Vital   |
| INP  | Interaction to Next Paint - Core Web Vital |
| MCP  | Model Context Protocol                     |
| CPC  | Cost Per Click                             |

### D. Changelog

| Version | Date       | Changes               |
| ------- | ---------- | --------------------- |
| 1.0.0   | 2026-01-30 | Initial specification |

---

_This specification was created with assistance from Claude Code (Opus 4.5)._
