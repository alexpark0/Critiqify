// Deletes saved recordings and logs older than RETENTION_DAYS (default 30).
//
// A pg_cron job (migration 20261206000000) calls this once a day with a
// secret it reads from Vault. The function checks that secret against Vault
// too, so nothing has to be configured by hand.
//
// Deploy: supabase functions deploy retention --no-verify-jwt

import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import {
  EXPIRED_PAGE,
  MAX_PAGES_PER_RUN,
  REMOVE_BATCH,
  chunk,
  parseRetentionDays,
  retentionCutoff,
} from "./policy.js";

const BUCKET = "videos";
const env = (name: string) => Deno.env.get(name) ?? "";

const SUPABASE_URL = env("SUPABASE_URL");
// Same override as the gemini function, for projects with legacy keys off.
const SERVICE_ROLE_KEY = env("CRITIQIFY_SERVICE_KEY") || env("SUPABASE_SERVICE_ROLE_KEY");
const RETENTION_DAYS = parseRetentionDays(Deno.env.get("RETENTION_DAYS"));

const admin = SUPABASE_URL && SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  : null;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only." });
  if (!admin) return json(500, { error: "Missing Supabase service credentials." });

  const secret = req.headers.get("x-retention-secret") ?? "";
  const { data: valid, error: verifyError } = await admin.rpc("verify_retention_secret", {
    p_secret: secret,
  });
  if (verifyError) {
    console.error("[retention] could not verify the caller", { message: verifyError.message });
    return json(503, { error: "Could not verify the caller." });
  }
  if (valid !== true) return json(401, { error: "Unauthorized." });

  const cutoff = retentionCutoff(new Date(), RETENTION_DAYS).toISOString();
  let removedFiles = 0;

  for (let page = 0; page < MAX_PAGES_PER_RUN; page += 1) {
    const { data, error } = await admin.rpc("expired_recordings", {
      p_cutoff: cutoff,
      p_limit: EXPIRED_PAGE,
    });
    if (error) {
      console.error("[retention] listing expired recordings failed", { message: error.message });
      return json(500, { error: "Listing expired recordings failed.", removedFiles });
    }
    const names = (Array.isArray(data) ? data : [])
      .map((row: { name?: string }) => row?.name)
      .filter((name): name is string => typeof name === "string" && name.length > 0);
    if (names.length === 0) break;

    for (const batch of chunk(names, REMOVE_BATCH)) {
      const { error: removeError } = await admin.storage.from(BUCKET).remove(batch);
      if (removeError) {
        console.error("[retention] removing recordings failed", { message: removeError.message });
        return json(500, { error: "Removing recordings failed.", removedFiles });
      }
      removedFiles += batch.length;
    }
    if (names.length < EXPIRED_PAGE) break;
  }

  // Logs are deleted after their files. If a run stops partway, the next
  // day's run picks up whatever is left.
  const { data: rows, error: rowError } = await admin
    .from("videos")
    .delete()
    .lt("created_at", cutoff)
    .select("id");
  if (rowError) {
    console.error("[retention] deleting logs failed", { message: rowError.message });
    return json(500, { error: "Deleting logs failed.", removedFiles });
  }

  const removedRows = Array.isArray(rows) ? rows.length : 0;
  console.log("[retention] done", { cutoff, removedFiles, removedRows });
  return json(200, { cutoff, retentionDays: RETENTION_DAYS, removedFiles, removedRows });
});
