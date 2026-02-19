/**
 * Cron Job: HubSpot Ticket Ingestion
 *
 * Fetches recent tickets from HubSpot, extracts conversation content,
 * generates embeddings, and upserts to pgvector.
 * Triggered daily via pg_cron.
 *
 * Environment:
 * - HUBSPOT_PRIVATE_APP_TOKEN: HubSpot private app token
 * - SUPABASE_URL: Auto-injected
 * - SUPABASE_SERVICE_ROLE_KEY: Auto-injected
 * - OPENAI_API_KEY: For embedding generation
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const HUBSPOT_TOKEN = Deno.env.get("HUBSPOT_PRIVATE_APP_TOKEN");
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
const HUBSPOT_API_BASE = "https://api.hubapi.com";
const HUBSPOT_PORTAL_ID = "YOUR_PORTAL_ID";

// Engagement types to skip (system messages)
const SKIP_ENGAGEMENT_TYPES = new Set(["PUBLISHING_TASK", "MEETING", "TASK"]);

interface HubSpotTicket {
  id: string;
  properties: {
    subject?: string;
    content?: string;
    createdate?: string;
    hs_ticket_priority?: string;
    hs_ticket_category?: string;
    hs_lastmodifieddate?: string;
  };
}

interface HubSpotEngagement {
  engagement: {
    type: string;
    timestamp: number;
  };
  metadata: {
    from?: { email?: string };
    subject?: string;
    body?: string;
    text?: string;
    durationMilliseconds?: number;
  };
}

// HubSpot API helpers
async function hubspotRequest(
  endpoint: string,
  method: string = "GET",
  // deno-lint-ignore no-explicit-any
  data?: any,
) {
  const url = `${HUBSPOT_API_BASE}${endpoint}`;

  const options: RequestInit = {
    method,
    headers: {
      Authorization: `Bearer ${HUBSPOT_TOKEN}`,
      "Content-Type": "application/json",
    },
  };

  if (data) {
    options.body = JSON.stringify(data);
  }

  const res = await fetch(url, options);
  const result = await res.json();

  if (!res.ok) {
    throw new Error(`HubSpot API error: ${JSON.stringify(result)}`);
  }

  return result;
}

async function fetchRecentTickets(hours: number): Promise<HubSpotTicket[]> {
  const sinceTs = Date.now() - hours * 60 * 60 * 1000;

  const searchRequest = {
    filterGroups: [
      {
        filters: [
          {
            propertyName: "hs_lastmodifieddate",
            operator: "GTE",
            value: sinceTs.toString(),
          },
        ],
      },
    ],
    sorts: [{ propertyName: "hs_lastmodifieddate", direction: "DESCENDING" }],
    properties: [
      "subject",
      "content",
      "createdate",
      "hs_lastmodifieddate",
      "hs_ticket_priority",
      "hs_ticket_category",
    ],
    limit: 100,
  };

  const result = await hubspotRequest(
    "/crm/v3/objects/tickets/search",
    "POST",
    searchRequest,
  );
  const tickets: HubSpotTicket[] = result.results || [];

  // Paginate if needed (up to 200 tickets per run)
  if (result.paging?.next && tickets.length < 200) {
    const nextRequest = { ...searchRequest, after: result.paging.next.after };
    const nextResult = await hubspotRequest(
      "/crm/v3/objects/tickets/search",
      "POST",
      nextRequest,
    );
    tickets.push(...(nextResult.results || []));
  }

  return tickets.slice(0, 200);
}

async function fetchTicketEngagements(
  ticketId: string,
): Promise<HubSpotEngagement[]> {
  try {
    const assocResult = await hubspotRequest(
      `/crm/v3/objects/tickets/${ticketId}/associations/engagements`,
    );
    const engagementIds = (assocResult.results || [])
      .map((r: { id: string }) => r.id)
      .slice(0, 50);

    const engagements: HubSpotEngagement[] = [];

    for (const engId of engagementIds) {
      try {
        const eng = await hubspotRequest(
          `/engagements/v1/engagements/${engId}`,
        );
        if (!SKIP_ENGAGEMENT_TYPES.has(eng.engagement?.type)) {
          engagements.push(eng);
        }
      } catch {
        // Skip individual engagement errors
      }
    }

    return engagements;
  } catch {
    return [];
  }
}

function stripHtml(text: string): string {
  return text.replace(/<[^>]+>/g, "").trim();
}

function renderConversation(
  ticket: HubSpotTicket,
  engagements: HubSpotEngagement[],
): string {
  const props = ticket.properties;

  const lines = [
    `Ticket ID: ${ticket.id}`,
    `Subject: ${props.subject || "No subject"}`,
    `Priority: ${props.hs_ticket_priority || "unknown"}`,
    `Category: ${props.hs_ticket_category || "unknown"}`,
    `Created: ${props.createdate || "unknown"}`,
    "",
    "--- Conversation ---",
    "",
  ];

  // Initial ticket content
  if (props.content) {
    lines.push(`[Initial Request]\n${props.content}\n`);
  }

  // Sort engagements by timestamp
  const sortedEngagements = [...engagements].sort(
    (a, b) => (a.engagement?.timestamp || 0) - (b.engagement?.timestamp || 0),
  );

  for (const eng of sortedEngagements) {
    const engType = eng.engagement?.type || "";
    const timestamp = eng.engagement?.timestamp || 0;
    const dt = timestamp ? new Date(timestamp).toISOString() : "unknown";

    const metadata = eng.metadata || {};

    if (engType === "EMAIL") {
      const fromEmail = metadata.from?.email || "unknown";
      const subject = metadata.subject || "";
      let body = metadata.text || metadata.body || "";
      if (body.includes("<")) {
        body = stripHtml(body);
      }
      lines.push(`[${dt}] EMAIL from ${fromEmail}`);
      if (subject) {
        lines.push(`Subject: ${subject}`);
      }
      lines.push(body.slice(0, 2000));
      lines.push("");
    } else if (engType === "NOTE") {
      let body = metadata.body || "";
      if (body.includes("<")) {
        body = stripHtml(body);
      }
      lines.push(`[${dt}] NOTE`);
      lines.push(body.slice(0, 1000));
      lines.push("");
    } else if (engType === "CALL") {
      const body = metadata.body || "";
      const duration = (metadata.durationMilliseconds || 0) / 1000;
      lines.push(`[${dt}] CALL (${duration}s)`);
      if (body) {
        lines.push(body.slice(0, 1000));
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

// Embedding generation
async function generateEmbedding(text: string): Promise<number[]> {
  const res = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      input: text.slice(0, 8000),
      model: "text-embedding-3-small",
    }),
  });

  const data = await res.json();
  if (data.error) {
    throw new Error(`OpenAI error: ${data.error.message}`);
  }
  return data.data[0].embedding;
}

// Hash for change detection
async function sha256(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  // Verify internal call (service role or cron)
  const authHeader = req.headers.get("Authorization");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!authHeader?.includes(serviceKey || "")) {
    return new Response("Unauthorized", { status: 401 });
  }

  if (!HUBSPOT_TOKEN) {
    return new Response(
      JSON.stringify({ error: "HUBSPOT_PRIVATE_APP_TOKEN not configured" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  if (!OPENAI_API_KEY) {
    return new Response(
      JSON.stringify({ error: "OPENAI_API_KEY not configured" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  try {
    // Parse hours from request body or default to 48
    let hours = 48;
    try {
      const body = await req.json();
      hours = body.hours || 48;
    } catch {
      // No body, use default
    }

    console.log(`Fetching tickets modified in last ${hours}h...`);

    // Fetch recent tickets
    const tickets = await fetchRecentTickets(hours);
    console.log(`Found ${tickets.length} tickets`);

    // Set up Supabase client
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    let success = 0;
    let skipped = 0;
    let failed = 0;

    for (const ticket of tickets) {
      try {
        // Fetch engagements
        const engagements = await fetchTicketEngagements(ticket.id);

        if (engagements.length === 0) {
          skipped++;
          continue;
        }

        // Render content
        const content = renderConversation(ticket, engagements);
        const checksum = await sha256(content);

        // Check if already exists with same checksum
        const { data: existing } = await supabase
          .from("gpt_hubspot.ticket_transcripts")
          .select("checksum")
          .eq("ticket_id", ticket.id)
          .single();

        if (existing?.checksum === checksum) {
          skipped++;
          continue;
        }

        // Generate embedding
        const embedding = await generateEmbedding(content);

        // Build HubSpot link
        const hubspotLink = `https://app-eu1.hubspot.com/contacts/${HUBSPOT_PORTAL_ID}/record/0-5/${ticket.id}`;

        // Parse create date
        let createDate = null;
        if (ticket.properties.createdate) {
          try {
            createDate = new Date(ticket.properties.createdate).toISOString();
          } catch {
            // Invalid date
          }
        }

        // Upsert via RPC
        const { error } = await supabase.rpc("upsert_ticket_transcript", {
          p_ticket_id: ticket.id,
          p_subject: ticket.properties.subject || "No subject",
          p_content: content,
          p_embedding: `[${embedding.join(",")}]`,
          p_category: ticket.properties.hs_ticket_category,
          p_priority: ticket.properties.hs_ticket_priority,
          p_message_count: engagements.length,
          p_hubspot_link: hubspotLink,
          p_create_date: createDate,
          p_checksum: checksum,
        });

        if (error) {
          console.error(`Failed to upsert ${ticket.id}:`, error);
          failed++;
        } else {
          success++;
        }

        // Rate limit (respect OpenAI limits)
        await new Promise((r) => setTimeout(r, 350));
      } catch (err) {
        console.error(`Error processing ${ticket.id}:`, err);
        failed++;
      }
    }

    const result = {
      status: "success",
      hours,
      tickets_found: tickets.length,
      success,
      skipped,
      failed,
      timestamp: new Date().toISOString(),
    };

    console.log("Ingestion complete:", result);

    return new Response(JSON.stringify(result), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Ingestion error:", error);
    return new Response(
      JSON.stringify({ error: "Ingestion failed", details: String(error) }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});
