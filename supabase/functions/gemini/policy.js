// Request policy for the gemini edge function.
//
// Everything here is plain JavaScript with no Deno or Node globals, so the
// function (index.ts) can import it and `npm test` can exercise it directly.

export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_ORIGIN = "https://generativelanguage.googleapis.com";
export const FILE_URI_PREFIX = `${GEMINI_ORIGIN}/v1beta/files/`;

export const HOUR_SECONDS = 60 * 60;
export const DAY_SECONDS = 24 * HOUR_SECONDS;

export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

// Each limit can be overridden with a function secret named in LIMIT_ENV,
// for example `supabase secrets set LIMIT_GENERATE_PER_HOUR=60`.
export const DEFAULT_LIMITS = Object.freeze({
  generatePerHour: 40,
  generatePerDay: 200,
  generateGlobalPerDay: 2000,
  uploadPerHour: 10,
  uploadPerDay: 40,
  uploadGlobalPerDay: 400,
  pollPerHour: 900,
  maxOutputTokens: 16384,
  maxRequestBytes: 20 * 1024 * 1024,
  maxInlineBytes: 15 * 1024 * 1024,
  maxUploadBytes: 200 * 1024 * 1024,
  maxTextChars: 200000,
  maxTurns: 60,
  maxParts: 200,
});

export const LIMIT_ENV = Object.freeze({
  generatePerHour: "LIMIT_GENERATE_PER_HOUR",
  generatePerDay: "LIMIT_GENERATE_PER_DAY",
  generateGlobalPerDay: "LIMIT_GENERATE_GLOBAL_PER_DAY",
  uploadPerHour: "LIMIT_UPLOAD_PER_HOUR",
  uploadPerDay: "LIMIT_UPLOAD_PER_DAY",
  uploadGlobalPerDay: "LIMIT_UPLOAD_GLOBAL_PER_DAY",
  pollPerHour: "LIMIT_POLL_PER_HOUR",
  maxOutputTokens: "LIMIT_MAX_OUTPUT_TOKENS",
  maxUploadBytes: "LIMIT_MAX_UPLOAD_BYTES",
});

const VIDEO_MIME_TYPES = new Set(["video/webm", "video/mp4", "video/quicktime", "video/mpeg"]);
const CONTENT_FIELDS = ["contents", "systemInstruction", "safetySettings"];
const BLOCKED_PART_FIELDS = [
  "functionCall",
  "functionResponse",
  "executableCode",
  "codeExecutionResult",
  "toolCall",
  "toolResponse",
];
// Output modes Critiqify never asks for. candidateCount multiplies the cost
// of a call, and the others switch to image or audio output.
const BLOCKED_GENERATION_FIELDS = [
  "candidateCount",
  "responseModalities",
  "speechConfig",
  "imageConfig",
  "audioTimestamp",
];
const DEFAULT_ALLOW_HEADERS = [
  "authorization",
  "content-type",
  "x-goog-api-key",
  "x-goog-api-client",
  "x-server-timeout",
  "x-goog-upload-protocol",
  "x-goog-upload-command",
  "x-goog-upload-header-content-length",
  "x-goog-upload-header-content-type",
].join(", ");

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function reject(message, status = 400) {
  return { ok: false, status, message };
}

export function baseMimeType(value) {
  return typeof value === "string" ? value.split(";")[0].trim().toLowerCase() : "";
}

export function isVideoMimeType(value) {
  return VIDEO_MIME_TYPES.has(baseMimeType(value));
}

export function readLimits(getEnv) {
  const limits = { ...DEFAULT_LIMITS };
  for (const [key, name] of Object.entries(LIMIT_ENV)) {
    const raw = getEnv(name);
    if (raw === undefined || raw === null || raw === "") continue;
    const value = Number(raw);
    if (Number.isInteger(value) && value > 0) limits[key] = value;
  }
  return limits;
}

export function parseAllowedOrigins(value) {
  const list = String(value || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return list.length > 0 ? list : [...DEFAULT_ALLOWED_ORIGINS];
}

/**
 * CORS headers for a request. Returns {} for a non-browser call (no Origin)
 * and null when the Origin is not on the allowlist.
 */
export function corsHeaders(origin, allowedOrigins, requestedHeaders) {
  if (!origin) return {};
  if (!allowedOrigins.includes("*") && !allowedOrigins.includes(origin)) return null;
  const requested = String(requestedHeaders || "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => /^[A-Za-z0-9-]{1,64}$/.test(name));
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": requested.length > 0 ? requested.join(", ") : DEFAULT_ALLOW_HEADERS,
    "Access-Control-Expose-Headers": "x-goog-upload-url, retry-after",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function bearerToken(header) {
  const match = /^Bearer\s+(\S+)$/i.exec(String(header || "").trim());
  return match ? match[1] : "";
}

/** The Gemini path after the function's own prefix, decoded. */
export function functionPath(pathname) {
  let path = String(pathname || "/");
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the raw path. classifyRoute will refuse anything it doesn't know.
  }
  path = path.replace(/^\/functions\/v1(?=\/)/, "").replace(/^\/gemini(?=\/|$)/, "");
  return path || "/";
}

/**
 * The three Gemini calls Critiqify makes. Everything else is refused, so the
 * proxy can't be used to list or delete files, call other models, or reach
 * other Google APIs with the server's key.
 */
export function classifyRoute(method, path, model) {
  if (method === "POST" && path === `/v1beta/models/${model}:generateContent`) {
    return { kind: "generate" };
  }
  if (method === "POST" && path === "/upload/v1beta/files") return { kind: "upload" };
  const file = /^\/v1beta\/files\/([a-z0-9-]{1,64})$/.exec(path);
  if (method === "GET" && file) return { kind: "poll", fileId: file[1] };
  if (/^\/v1beta\/models\/[^/]+:(generateContent|streamGenerateContent)$/.test(path)) {
    return { kind: "wrong-model" };
  }
  return null;
}

function checkContent(content, tally, limits) {
  if (!isObject(content) || !Array.isArray(content.parts)) {
    return "Each content entry needs a parts array.";
  }
  if (content.role !== undefined && content.role !== "user" && content.role !== "model") {
    return "Content role must be user or model.";
  }
  for (const part of content.parts) {
    if (!isObject(part)) return "Each part must be an object.";
    tally.parts += 1;
    if (tally.parts > limits.maxParts) return `A request can have at most ${limits.maxParts} parts.`;
    if (BLOCKED_PART_FIELDS.some((field) => part[field] !== undefined)) {
      return "Tool calls are not available through Critiqify.";
    }
    if (part.text !== undefined) {
      if (typeof part.text !== "string") return "Text parts must be strings.";
      tally.text += part.text.length;
      if (tally.text > limits.maxTextChars) {
        return `A request can include at most ${limits.maxTextChars} characters of text.`;
      }
    }
    if (part.inlineData !== undefined) {
      const inline = isObject(part.inlineData) ? part.inlineData : {};
      if (!isVideoMimeType(inline.mimeType)) return "Only video can be sent inline.";
      if (typeof inline.data !== "string") return "Inline video must be base64 text.";
      tally.inline += Math.floor((inline.data.length * 3) / 4);
      if (tally.inline > limits.maxInlineBytes) {
        return "This inline video is too large. Larger clips go through the Files API.";
      }
    }
    if (part.fileData !== undefined) {
      const file = isObject(part.fileData) ? part.fileData : {};
      if (typeof file.fileUri !== "string" || !file.fileUri.startsWith(FILE_URI_PREFIX)) {
        return "Only files uploaded through Critiqify can be referenced.";
      }
      if (file.mimeType !== undefined && !isVideoMimeType(file.mimeType)) {
        return "Only video files can be referenced.";
      }
    }
  }
  return "";
}

function sanitizeGenerationConfig(config, maxOutputTokens) {
  const clean = isObject(config) ? { ...config } : {};
  for (const field of BLOCKED_GENERATION_FIELDS) delete clean[field];
  const asked = Number(clean.maxOutputTokens);
  clean.maxOutputTokens =
    Number.isInteger(asked) && asked > 0 ? Math.min(asked, maxOutputTokens) : maxOutputTokens;
  if (isObject(clean.thinkingConfig)) {
    const thinking = { ...clean.thinkingConfig };
    const budget = Number(thinking.thinkingBudget);
    if (Number.isFinite(budget) && budget > maxOutputTokens) thinking.thinkingBudget = maxOutputTokens;
    clean.thinkingConfig = thinking;
  }
  return clean;
}

/**
 * Validates a generateContent body and returns the subset that is forwarded.
 * Top-level fields other than contents, systemInstruction, safetySettings and
 * generationConfig (tools, toolConfig, cachedContent, ...) are dropped.
 */
export function sanitizeGenerateBody(body, limits = DEFAULT_LIMITS) {
  if (!isObject(body)) return reject("The request body must be a JSON object.");
  const { contents } = body;
  if (!Array.isArray(contents) || contents.length === 0) {
    return reject("contents must be a non-empty array.");
  }
  if (contents.length > limits.maxTurns) {
    return reject(`A conversation can have at most ${limits.maxTurns} turns.`);
  }

  const tally = { parts: 0, text: 0, inline: 0 };
  for (const content of contents) {
    const problem = checkContent(content, tally, limits);
    if (problem) return reject(problem);
  }
  if (body.systemInstruction !== undefined) {
    const problem = checkContent(body.systemInstruction, tally, limits);
    if (problem) return reject(problem);
  }
  if (body.safetySettings !== undefined && !Array.isArray(body.safetySettings)) {
    return reject("safetySettings must be an array.");
  }

  const clean = {};
  for (const field of CONTENT_FIELDS) {
    if (body[field] !== undefined) clean[field] = body[field];
  }
  clean.generationConfig = sanitizeGenerationConfig(body.generationConfig, limits.maxOutputTokens);
  return { ok: true, body: clean };
}

/** Checks the headers on a resumable upload start request. */
export function validateUploadStart(headers, limits = DEFAULT_LIMITS) {
  const header = (name) => String(headers.get(name) || "").trim();
  if (header("x-goog-upload-protocol").toLowerCase() !== "resumable") {
    return reject("Only resumable uploads are supported.");
  }
  if (header("x-goog-upload-command").toLowerCase() !== "start") {
    return reject("Only the start of an upload goes through Critiqify.");
  }
  const size = Number(header("x-goog-upload-header-content-length"));
  if (!Number.isInteger(size) || size <= 0) return reject("Declare the upload size in bytes.");
  if (size > limits.maxUploadBytes) {
    const megabytes = Math.floor(limits.maxUploadBytes / (1024 * 1024));
    return reject(`Recordings are limited to ${megabytes} MB.`, 413);
  }
  const mimeType = baseMimeType(header("x-goog-upload-header-content-type"));
  if (!VIDEO_MIME_TYPES.has(mimeType)) return reject("Only video uploads are allowed.");
  return { ok: true, size, mimeType };
}

export function sanitizeDisplayName(body) {
  const file = isObject(body) && isObject(body.file) ? body.file : {};
  const raw = typeof file.displayName === "string" ? file.displayName : file.display_name;
  // eslint-disable-next-line no-control-regex
  const name = typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
  return name.slice(0, 120) || "interview-answer";
}

/**
 * The upload session URL Google returned, or "" when it is not a Gemini
 * upload URL. A `key` query parameter is removed so the server's key can
 * never reach the browser this way.
 */
export function sanitizeUploadUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.origin !== GEMINI_ORIGIN || !url.pathname.startsWith("/upload/")) return "";
    url.searchParams.delete("key");
    return url.toString();
  } catch {
    return "";
  }
}

/**
 * Rate-limit rules for one call. Every rule must pass. The bucket includes the
 * window length so hourly and daily counters never share a row.
 */
export function rateLimitRules(kind, userId, limits = DEFAULT_LIMITS) {
  const user = `user:${userId}`;
  const rule = (subject, name, window, limit, scope) => ({
    subject,
    bucket: `${name}:${window}`,
    window,
    limit,
    scope,
    kind: name,
  });
  switch (kind) {
    case "generate":
      return [
        rule(user, "generate", HOUR_SECONDS, limits.generatePerHour, "user"),
        rule(user, "generate", DAY_SECONDS, limits.generatePerDay, "user"),
        rule("global", "generate", DAY_SECONDS, limits.generateGlobalPerDay, "global"),
      ];
    case "upload":
      return [
        rule(user, "upload", HOUR_SECONDS, limits.uploadPerHour, "user"),
        rule(user, "upload", DAY_SECONDS, limits.uploadPerDay, "user"),
        rule("global", "upload", DAY_SECONDS, limits.uploadGlobalPerDay, "global"),
      ];
    case "poll":
      return [rule(user, "poll", HOUR_SECONDS, limits.pollPerHour, "user")];
    default:
      return [];
  }
}

const LIMIT_NOUNS = {
  generate: "Gemini requests",
  upload: "video uploads",
  poll: "upload status checks",
};

function waitText(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

export function limitMessage(rule, resetAt, now = Date.now()) {
  const noun = LIMIT_NOUNS[rule?.kind] || "requests";
  const wait = waitText(Math.max(0, new Date(resetAt).getTime() - now));
  if (rule?.scope === "global") {
    return `Critiqify has used its shared daily budget of ${noun}. Try again in ${wait}.`;
  }
  const period = rule?.window === DAY_SECONDS ? "per day" : "per hour";
  return `You've reached Critiqify's limit of ${rule?.limit} ${noun} ${period}. Try again in ${wait}.`;
}

/**
 * Error body in the same shape as a Google API error, so the SDK surfaces it
 * as an ApiError and the app can read `status` to tell proxy refusals apart
 * from Gemini errors.
 */
export function proxyErrorBody(code, status, message) {
  return { error: { code, status, message } };
}
