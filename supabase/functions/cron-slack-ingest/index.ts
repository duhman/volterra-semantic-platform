/**
 * Cron Job: Slack Thread Ingestion
 *
 * Fetches recent threads from #help-me-platform and upserts to pgvector.
 * Triggered daily via pg_cron.
 *
 * Environment:
 * - SLACK_BOT_TOKEN: Slack bot OAuth token
 * - SUPABASE_URL: Auto-injected
 * - SUPABASE_SERVICE_ROLE_KEY: Auto-injected
 * - OPENAI_API_KEY: For embedding generation
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CHANNEL_ID =
  Deno.env.get("HELP_ME_PLATFORM_CHANNEL_ID") || "YOUR_SLACK_CHANNEL_ID";
const CHANNEL_NAME = "#help-me-platform";
const SLACK_BOT_TOKEN = Deno.env.get("SLACK_BOT_TOKEN");
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");

// Message subtypes to skip
const SKIP_SUBTYPES = new Set([
  "channel_join",
  "channel_leave",
  "channel_topic",
  "channel_purpose",
  "channel_name",
  "channel_archive",
  "channel_unarchive",
  "pinned_item",
  "unpinned_item",
  "file_comment",
  "thread_broadcast",
]);

const OPS_CORNER_PREFIX = "Ops Corner Today";

interface SlackMessage {
  type?: string;
  subtype?: string;
  user?: string;
  username?: string;
  text?: string;
  ts: string;
  thread_ts?: string;
  reply_count?: number;
  user_profile?: {
    real_name?: string;
    display_name?: string;
  };
  files?: {
    name?: string;
    mimetype?: string;
    permalink?: string;
    url_private?: string;
  }[];
  blocks?: unknown[];
}

interface NormalizedMessage {
  ts: string;
  text: string;
  user?: string;
  username?: string;
}

// Slack API helpers
async function slackApi(endpoint: string, params: Record<string, string> = {}) {
  const url = new URL(`https://slack.com/api/${endpoint}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${SLACK_BOT_TOKEN}` },
  });

  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Slack API error: ${data.error}`);
  }
  return data;
}

async function fetchChannelMessages(oldest: string): Promise<SlackMessage[]> {
  const messages: SlackMessage[] = [];
  let cursor: string | undefined;

  do {
    const params: Record<string, string> = {
      channel: CHANNEL_ID,
      oldest,
      limit: "200",
    };
    if (cursor) params.cursor = cursor;

    const data = await slackApi("conversations.history", params);
    messages.push(...(data.messages || []));
    cursor = data.response_metadata?.next_cursor;
  } while (cursor);

  return messages;
}

async function fetchThreadReplies(threadTs: string): Promise<SlackMessage[]> {
  const messages: SlackMessage[] = [];
  let cursor: string | undefined;

  do {
    const params: Record<string, string> = {
      channel: CHANNEL_ID,
      ts: threadTs,
      limit: "200",
    };
    if (cursor) params.cursor = cursor;

    const data = await slackApi("conversations.replies", params);
    messages.push(...(data.messages || []));
    cursor = data.response_metadata?.next_cursor;
  } while (cursor);

  return messages;
}

// Message processing
function extractText(message: SlackMessage): string {
  const parts: string[] = [];

  if (message.text) {
    parts.push(message.text.trim());
  }

  // Extract from rich_text blocks
  const blocks = message.blocks || [];
  for (const block of blocks as any[]) {
    if (block.type !== "rich_text") continue;
    for (const el of block.elements || []) {
      if (el.type === "rich_text_section") {
        const text = (el.elements || [])
          .map((c: any) => c.text || "")
          .filter(Boolean)
          .join("");
        if (text.trim()) parts.push(text.trim());
      }
    }
  }

  // File attachments
  for (const file of message.files || []) {
    const name = file.name || "file";
    const url = file.permalink || file.url_private || "";
    parts.push(`[Attachment: ${name}] ${url}`);
  }

  return parts.join("\n");
}

function normalizeMessage(message: SlackMessage): NormalizedMessage | null {
  if (message.subtype && SKIP_SUBTYPES.has(message.subtype)) return null;
  if (message.type && message.type !== "message") return null;
  if (!message.ts) return null;

  return {
    ts: message.ts,
    text: extractText(message),
    user: message.user,
    username:
      message.username ||
      message.user_profile?.real_name ||
      message.user_profile?.display_name ||
      message.user,
  };
}

function tsToIso(ts: string): string {
  const seconds = parseFloat(ts.split(".")[0]);
  return new Date(seconds * 1000).toISOString();
}

function renderThread(threadTs: string, messages: NormalizedMessage[]): string {
  if (!messages.length) return "";

  messages.sort((a, b) => parseFloat(a.ts) - parseFloat(b.ts));

  const startIso = tsToIso(messages[0].ts);
  const endIso = tsToIso(messages[messages.length - 1].ts);
  const participants = [
    ...new Set(messages.map((m) => m.user || m.username || "").filter(Boolean)),
  ];
  const rootAuthor = messages[0].username || messages[0].user || "unknown";
  const permalink = `https://your-workspace.slack.com/archives/${CHANNEL_ID}/p${threadTs.replace(".", "")}`;

  const header = [
    `Channel: ${CHANNEL_NAME} (${CHANNEL_ID})`,
    `Thread TS: ${threadTs}`,
    `Messages: ${messages.length}`,
    `Participants: ${participants.length}`,
    `Root author: ${rootAuthor}`,
    `Date range: ${startIso} -> ${endIso}`,
    `Permalink: ${permalink}`,
  ];

  const body = messages
    .map((msg) => {
      const when = tsToIso(msg.ts);
      const author = msg.username || msg.user || "unknown";
      const text = msg.text || "(no text)";
      return `[${when}] ${author}: ${text}`;
    })
    .join("\n\n");

  return header.join("\n") + "\n\n----\n" + body;
}

function isOpsCorner(messages: NormalizedMessage[]): boolean {
  return messages[0]?.text?.includes(OPS_CORNER_PREFIX) || false;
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
      input: text,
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

  if (!SLACK_BOT_TOKEN) {
    return new Response(
      JSON.stringify({ error: "SLACK_BOT_TOKEN not configured" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  if (!OPENAI_API_KEY) {
    return new Response(
      JSON.stringify({ error: "OPENAI_API_KEY not configured" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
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

    const cutoffMs = Date.now() - hours * 60 * 60 * 1000;
    const oldest = Math.floor(cutoffMs / 1000).toString();

    console.log(
      `Fetching threads since ${new Date(cutoffMs).toISOString()} (${hours}h)`,
    );

    // Fetch channel messages
    const channelMessages = await fetchChannelMessages(oldest);
    console.log(`Fetched ${channelMessages.length} channel messages`);

    // Find unique thread roots with recent activity
    const threadActivity = new Map<string, number>();
    for (const msg of channelMessages) {
      if (msg.subtype && SKIP_SUBTYPES.has(msg.subtype)) continue;
      if (msg.type && msg.type !== "message") continue;
      if (!msg.ts) continue;

      const threadTs = msg.thread_ts || msg.ts;
      const activity = parseFloat(msg.ts) * 1000;
      threadActivity.set(
        threadTs,
        Math.max(threadActivity.get(threadTs) || 0, activity),
      );
    }

    // Sort by most recent activity
    const threadIds = Array.from(threadActivity.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([ts]) => ts)
      .slice(0, 50); // Process up to 50 threads per run

    console.log(`Found ${threadIds.length} threads with recent activity`);

    // Set up Supabase client
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    let success = 0;
    let skipped = 0;
    let failed = 0;

    for (const threadTs of threadIds) {
      try {
        // Fetch full thread
        const threadMessages = await fetchThreadReplies(threadTs);
        const normalized = threadMessages
          .map(normalizeMessage)
          .filter((m): m is NormalizedMessage => m !== null)
          .sort((a, b) => parseFloat(a.ts) - parseFloat(b.ts));

        if (!normalized.length) {
          skipped++;
          continue;
        }

        // Skip Ops Corner threads
        if (isOpsCorner(normalized)) {
          skipped++;
          continue;
        }

        // Render and hash
        const content = renderThread(threadTs, normalized);
        const checksum = await sha256(content);

        // Check if already exists with same checksum
        const { data: existing } = await supabase
          .from("gpt_slack_insights.threads")
          .select("checksum")
          .eq("thread_ts", threadTs)
          .single();

        if (existing?.checksum === checksum) {
          skipped++;
          continue;
        }

        // Generate embedding
        const embedding = await generateEmbedding(content);

        // Prepare data
        const participants = [
          ...new Set(
            normalized.map((m) => m.user || m.username || "").filter(Boolean),
          ),
        ];
        const rootAuthor =
          normalized[0].username || normalized[0].user || "unknown";
        const dateStart = tsToIso(normalized[0].ts);
        const dateEnd = tsToIso(normalized[normalized.length - 1].ts);
        const slackLink = `https://your-workspace.slack.com/archives/${CHANNEL_ID}/p${threadTs.replace(".", "")}`;

        // Upsert via RPC
        const { error } = await supabase.rpc("upsert_slack_thread", {
          p_thread_ts: threadTs,
          p_channel_id: CHANNEL_ID,
          p_channel_name: CHANNEL_NAME,
          p_content: content,
          p_embedding: `[${embedding.join(",")}]`,
          p_participants: participants,
          p_root_author: rootAuthor,
          p_message_count: normalized.length,
          p_date_start: dateStart,
          p_date_end: dateEnd,
          p_slack_link: slackLink,
          p_checksum: checksum,
        });

        if (error) {
          console.error(`Failed to upsert ${threadTs}:`, error);
          failed++;
        } else {
          success++;
        }

        // Rate limit (respect OpenAI limits)
        await new Promise((r) => setTimeout(r, 350));
      } catch (err) {
        console.error(`Error processing ${threadTs}:`, err);
        failed++;
      }
    }

    const result = {
      status: "success",
      hours,
      threads_found: threadIds.length,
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
