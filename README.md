# Volterra Semantic Platform

> Multi-app semantic search platform powered by Supabase Edge Functions, pgvector embeddings, and GPT Actions.

![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue)
![Deno](https://img.shields.io/badge/Deno-Edge_Functions-black)
![Supabase](https://img.shields.io/badge/Supabase-pgvector-3ECF8E)
![OpenAI](https://img.shields.io/badge/OpenAI-Embeddings-412991)

## Architecture

```mermaid
graph TB
    GPT[GPT Actions] -->|HTTPS| EF[Edge Functions]
    Cron[pg_cron] -->|Scheduled| EF
    EF -->|Vector Search| DB[(PostgreSQL + pgvector)]
    EF -->|Embeddings| OAI[OpenAI API]
    EF -->|Crawl| FC[Firecrawl API]
    EF -->|Ads Data| GA[Google Ads API]

    subgraph Edge Functions
        LC[Leadership Coach]
        CS[Customer Support]
        DD[Due Diligence]
        GA2[Google Ads Analytics]
        SI[Slack Insights]
    end
```

## Applications

| App                      | Purpose                                       | Schema                 |
| ------------------------ | --------------------------------------------- | ---------------------- |
| **Leadership Coach**     | Semantic search over organizational knowledge | `gpt_leadership_coach` |
| **Customer Support**     | AI-powered support with ticket history        | `volterra_kb`          |
| **Due Diligence**        | Market research and competitive intelligence  | `volterra_dd`          |
| **Google Ads Analytics** | Natural language queries over ad performance  | `google_ads_api`       |
| **Slack Insights**       | Searchable archive of team discussions        | `hubspot_mcp`          |

## Key Features

- **Shared infrastructure** — Five GPT applications sharing one Supabase database with schema isolation
- **pgvector embeddings** — HNSW-indexed 1536-dimension vectors for sub-100ms semantic search
- **pg_cron scheduling** — Automated data ingestion and sync via database-level cron jobs
- **Edge Function architecture** — Deno-based serverless functions with JWT verification
- **Firecrawl integration** — Automated competitor website monitoring and pattern extraction

## Tech Stack

| Layer      | Technology                            |
| ---------- | ------------------------------------- |
| Runtime    | Deno (Supabase Edge Functions)        |
| Database   | PostgreSQL + pgvector (HNSW indexes)  |
| Embeddings | OpenAI text-embedding-3-small (1536d) |
| Scheduling | pg_cron + pg_net                      |
| APIs       | Google Ads API, Firecrawl, Slack      |

## Project Structure

```
supabase/
├── functions/
│   ├── gpt-leadership-coach/    # Semantic search over org knowledge
│   ├── gpt-customer-support/    # Support ticket search + context
│   ├── gpt-due-diligence/       # Market research queries
│   ├── gpt-google-ads/          # Ad performance analytics
│   ├── gpt-slack-insights/      # Team discussion search
│   ├── cron-firecrawl-research/ # Competitor monitoring
│   └── shared/                  # Common utilities
├── migrations/                  # Schema per application
scripts/                         # Ingestion and deployment scripts
```

## Getting Started

1. Install dependencies:

   ```bash
   npm install
   ```

2. Configure environment:

   ```bash
   cp .env.example .env
   ```

3. Start local Supabase:

   ```bash
   supabase start
   supabase db push
   ```

4. Serve Edge Functions locally:
   ```bash
   npm run dev
   ```

## Key Design Decisions

- **Schema-per-app isolation** — Each GPT application gets its own PostgreSQL schema, preventing data leakage
- **HNSW over IVFFlat** — Better recall accuracy for semantic search, worth the slightly higher index build time
- **Edge Functions over API routes** — Runs closer to the database, lower latency for vector operations
- **pg_cron for scheduling** — Database-native scheduling avoids external cron services

## Built By

Adrian Marten — [GitHub](https://github.com/adrianmarten)
