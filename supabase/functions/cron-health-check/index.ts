/**
 * Cron Job Health Check
 *
 * Returns JSON summary of all cron jobs and last run status.
 * Auth: X-Cron-Token (CRON_SHARED_SECRET) or service-role Authorization.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async (req) => {
  const cronToken = req.headers.get("X-Cron-Token") || "";
  const cronSecret = Deno.env.get("CRON_SHARED_SECRET") || "";
  const authHeader = req.headers.get("Authorization") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

  const hasCronAuth = cronSecret && cronToken === cronSecret;
  const hasServiceAuth = serviceKey && authHeader.includes(serviceKey);

  if (!hasCronAuth && !hasServiceAuth) {
    return new Response("Unauthorized", { status: 401 });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseKey) {
    return new Response(
      JSON.stringify({ error: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  const supabase = createClient(supabaseUrl, supabaseKey);
  const { data, error } = await supabase.rpc("cron_health");

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
  });
});
