// Critiqify's Gemini proxy.
//
// The browser never sees the Gemini API key. It sends Gemini SDK requests
// here with its Supabase session token. This function checks the session,
// allows only the calls Critiqify makes (see policy.js), applies per-user and
// global rate limits, and forwards the request to Google with the key it
// reads from the GEMINI_API_KEY secret.
//
// Deploy:  supabase functions deploy gemini --no-verify-jwt
// Secrets: supabase secrets set GEMINI_API_KEY=... ALLOWED_ORIGINS=https://your.site
//
// --no-verify-jwt is intentional: the session is verified below with
// auth.getUser, which works with both legacy JWT secrets and signing keys and
// lets CORS preflights through.

import { createClient } from "npm:@supabase/supabase-js@2.47.12";
import {
  DEFAULT_MODEL,
  GEMINI_ORIGIN,
  bearerToken,
  classifyRoute,
  corsHeaders,
  functionPath,
  limitMessage,
  parseAllowedOrigins,
  proxyErrorBody,
  rateLimitRules,
  readLimits,
  sanitizeDisplayName,
  sanitizeGenerateBody,
  sanitizeUploadUrl,
  validateUploadStart,
} from "./policy.js";

type Headers_ = Record<string, string>;
// Shapes returned by policy.js (plain JS, so TypeScript can't narrow them).
type Check = { ok: boolean; status?: number; message?: string; body?: unknown; size?: number; mimeType?: string };
type Route = { kind: string; fileId?: string } | null;

const env = (name: string) => Deno.env.get(name) ?? "";

const GEMINI_API_KEY = env("GEMINI_API_KEY");
const MODEL = env("GEMINI_MODEL") || DEFAULT_MODEL;
const ALLOWED_ORIGINS = parseAllowedOrigins(env("ALLOWED_ORIGINS"));
const LIMITS = readLimits(env);
const SUPABASE_URL = env("SUPABASE_URL");
// SUPABASE_SERVICE_ROLE_KEY is injected automatically. If the project has
// turned off legacy API keys, store a secret key (sb_secret_...) as
// CRITIQIFY_SERVICE_KEY instead. Names starting with SUPABASE_ are reserved.
const SERVICE_ROLE_KEY = env("CRITIQIFY_SERVICE_KEY") || env("SUPABASE_SERVICE_ROLE_KEY");

const admin = SUPABASE_URL && SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  : null;

function json(status: number, body: unknown, cors: Headers_, extra: Headers_ = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, ...extra, "content-type": "application/json" },
  });
}

function refuse(status: number, code: string, message: string, cors: Headers_, extra: Headers_ = {}) {
  return json(status, proxyErrorBody(status, code, message), cors, extra);
}

/** Copies Gemini's status and body, but none of its other headers. */
function relay(upstream: Response, cors: Headers_, extra: Headers_ = {}) {
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      ...cors,
      ...extra,
      "content-type": upstream.headers.get("content-type") ?? "application/json",
    },
  });
}

/** Reads at most `max` bytes. Returns null if the body is larger. */
async function readBodyLimited(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function verifiedUserId(req: Request): Promise<string> {
  const token = bearerToken(req.headers.get("authorization"));
  if (!token || !admin) return "";
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user?.id) return "";
  return data.user.id;
}

type Verdict = { allowed: boolean; rule?: number; reset_at?: string };

async function consumeRateLimits(rules: unknown[]): Promise<Verdict | null> {
  if (!admin) return null;
  const { data, error } = await admin.rpc("consume_rate_limits", { p_rules: rules });
  if (error || !data || typeof data.allowed !== "boolean") {
    console.error("[gemini-proxy] rate limiter failed", { message: error?.message });
    return null;
  }
  return data as Verdict;
}

async function proxyGenerate(req: Request, cors: Headers_) {
  const raw = await readBodyLimited(req, LIMITS.maxRequestBytes);
  if (raw === null) {
    return refuse(413, "CRITIQIFY_REJECTED", "This request is larger than Gemini accepts.", cors);
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return refuse(400, "CRITIQIFY_REJECTED", "The request body is not valid JSON.", cors);
  }
  const checked = sanitizeGenerateBody(body, LIMITS) as Check;
  if (!checked.ok) {
    return refuse(checked.status ?? 400, "CRITIQIFY_REJECTED", checked.message ?? "Request refused.", cors);
  }

  const upstream = await fetch(`${GEMINI_ORIGIN}/v1beta/models/${MODEL}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
    body: JSON.stringify(checked.body),
    signal: req.signal,
  });
  return relay(upstream, cors);
}

async function proxyUploadStart(req: Request, cors: Headers_, origin: string | null) {
  const checked = validateUploadStart(req.headers, LIMITS) as Check;
  if (!checked.ok) {
    return refuse(checked.status ?? 400, "CRITIQIFY_REJECTED", checked.message ?? "Upload refused.", cors);
  }

  const raw = await readBodyLimited(req, 8 * 1024);
  let displayName = "interview-answer";
  try {
    displayName = sanitizeDisplayName(raw ? JSON.parse(raw) : {});
  } catch {
    // Use the default name.
  }

  const headers: Headers_ = {
    "content-type": "application/json",
    "x-goog-api-key": GEMINI_API_KEY,
    "x-goog-upload-protocol": "resumable",
    "x-goog-upload-command": "start",
    "x-goog-upload-header-content-length": String(checked.size),
    "x-goog-upload-header-content-type": checked.mimeType,
  };
  // The browser uploads the bytes to the session URL itself. Google's upload
  // service answers CORS for the origin the session was started with.
  if (origin) headers.origin = origin;

  const upstream = await fetch(`${GEMINI_ORIGIN}/upload/v1beta/files`, {
    method: "POST",
    headers,
    body: JSON.stringify({ file: { displayName } }),
    signal: req.signal,
  });
  if (!upstream.ok) return relay(upstream, cors);

  const uploadUrl = sanitizeUploadUrl(upstream.headers.get("x-goog-upload-url"));
  if (!uploadUrl) {
    await upstream.body?.cancel();
    return refuse(502, "UNAVAILABLE", "Gemini did not return an upload URL.", cors);
  }
  return relay(upstream, cors, { "x-goog-upload-url": uploadUrl });
}

async function proxyFileGet(fileId: string, req: Request, cors: Headers_) {
  const upstream = await fetch(`${GEMINI_ORIGIN}/v1beta/files/${encodeURIComponent(fileId)}`, {
    headers: { "x-goog-api-key": GEMINI_API_KEY },
    signal: req.signal,
  });
  return relay(upstream, cors);
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const cors = corsHeaders(origin, ALLOWED_ORIGINS, req.headers.get("access-control-request-headers"));
  if (cors === null) {
    return refuse(403, "CRITIQIFY_REJECTED", `Origin ${origin} is not in ALLOWED_ORIGINS.`, {});
  }
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  if (!GEMINI_API_KEY || !admin) {
    console.error("[gemini-proxy] missing GEMINI_API_KEY or service role key");
    return refuse(500, "CRITIQIFY_CONFIG", "The Critiqify server has no Gemini API key configured.", cors);
  }

  const route = classifyRoute(req.method, functionPath(new URL(req.url).pathname), MODEL) as Route;
  if (!route) {
    return refuse(404, "CRITIQIFY_REJECTED", "Critiqify doesn't proxy this Gemini endpoint.", cors);
  }
  if (route.kind === "wrong-model") {
    return refuse(403, "CRITIQIFY_REJECTED", `Critiqify only calls ${MODEL}.`, cors);
  }

  const userId = await verifiedUserId(req);
  if (!userId) {
    return refuse(401, "CRITIQIFY_SESSION", "Your Critiqify session is missing or expired.", cors);
  }

  const rules = rateLimitRules(route.kind, userId, LIMITS);
  const verdict = await consumeRateLimits(rules);
  if (!verdict) {
    // Fail closed: without the limiter there is no spending cap.
    return refuse(503, "UNAVAILABLE", "Critiqify's rate limiter is unavailable. Try again shortly.", cors);
  }
  if (!verdict.allowed) {
    const rule = rules[verdict.rule ?? 0];
    const resetAt = verdict.reset_at ?? new Date(Date.now() + 60_000).toISOString();
    const retryAfter = Math.max(1, Math.ceil((new Date(resetAt).getTime() - Date.now()) / 1000));
    console.log("[gemini-proxy] limited", { userId, bucket: rule?.bucket, scope: rule?.scope });
    return refuse(429, "CRITIQIFY_LIMIT", limitMessage(rule, resetAt), cors, {
      "retry-after": String(retryAfter),
    });
  }

  try {
    switch (route.kind) {
      case "generate":
        return await proxyGenerate(req, cors);
      case "upload":
        return await proxyUploadStart(req, cors, origin);
      case "poll":
        return await proxyFileGet(route.fileId ?? "", req, cors);
    }
  } catch (error) {
    if (req.signal.aborted) return new Response(null, { status: 499, headers: cors });
    console.error("[gemini-proxy] upstream request failed", {
      kind: route.kind,
      message: error instanceof Error ? error.message : String(error),
    });
    return refuse(502, "UNAVAILABLE", "Couldn't reach Gemini.", cors);
  }
  return refuse(404, "CRITIQIFY_REJECTED", "Critiqify doesn't proxy this Gemini endpoint.", cors);
});
