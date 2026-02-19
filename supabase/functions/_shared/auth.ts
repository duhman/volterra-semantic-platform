import {
  createClient,
  SupabaseClient,
} from "https://esm.sh/@supabase/supabase-js@2.48.0";

interface GptApiKey {
  id: string;
  gpt_name: string;
  allowed_schemas: string[];
  rate_limit_per_minute: number;
}

/**
 * Verify API key from X-API-Key header
 * Returns the GPT configuration if valid, null if invalid
 */
export async function verifyGptAuth(
  req: Request,
  expectedGptName?: string,
): Promise<GptApiKey | null> {
  const apiKey =
    req.headers.get("x-api-key") ||
    req.headers.get("authorization")?.replace("Bearer ", "");

  if (!apiKey) {
    return null;
  }

  const supabase = createServiceClient();

  // Query the gpt_api_keys table
  const { data, error } = await supabase
    .from("gpt_api_keys")
    .select("id, gpt_name, allowed_schemas, rate_limit_per_minute")
    .eq("api_key", apiKey)
    .eq("is_active", true)
    .single();

  if (error || !data) {
    return null;
  }

  // If expectedGptName is provided, verify it matches
  if (expectedGptName && data.gpt_name !== expectedGptName) {
    return null;
  }

  // Update last_used_at
  await supabase
    .from("gpt_api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", data.id);

  return data as GptApiKey;
}

/**
 * Create Supabase client with service role (for backend operations)
 */
export function createServiceClient(): SupabaseClient {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  return createClient(supabaseUrl, supabaseKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Create Supabase client with schema-specific search_path
 * This is important for pgvector operations
 */
export function createSchemaClient(schema: string): SupabaseClient {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  return createClient(supabaseUrl, supabaseKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    db: {
      schema,
    },
  });
}
