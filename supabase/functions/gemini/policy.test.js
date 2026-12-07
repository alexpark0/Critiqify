import assert from "node:assert/strict";
import test from "node:test";
import {
  DAY_SECONDS,
  DEFAULT_ALLOWED_ORIGINS,
  DEFAULT_LIMITS,
  DEFAULT_MODEL,
  FILE_URI_PREFIX,
  HOUR_SECONDS,
  bearerToken,
  classifyRoute,
  corsHeaders,
  functionPath,
  limitMessage,
  parseAllowedOrigins,
  rateLimitRules,
  readLimits,
  sanitizeDisplayName,
  sanitizeGenerateBody,
  sanitizeUploadUrl,
  validateUploadStart,
} from "./policy.js";

const videoPart = { inlineData: { mimeType: "video/webm", data: "GkXfow==" }, mediaProcessing: "STATIC" };

function headers(values) {
  const map = new Map(Object.entries(values).map(([key, value]) => [key.toLowerCase(), value]));
  return { get: (name) => map.get(name.toLowerCase()) ?? null };
}

test("only Critiqify's three Gemini calls are routed, on the configured model", () => {
  const model = DEFAULT_MODEL;
  assert.deepEqual(classifyRoute("POST", `/v1beta/models/${model}:generateContent`, model), { kind: "generate" });
  assert.deepEqual(classifyRoute("POST", "/upload/v1beta/files", model), { kind: "upload" });
  assert.deepEqual(classifyRoute("GET", "/v1beta/files/abc-123", model), { kind: "poll", fileId: "abc-123" });

  assert.deepEqual(classifyRoute("POST", "/v1beta/models/gemini-3.8-pro:generateContent", model), {
    kind: "wrong-model",
  });
  assert.deepEqual(classifyRoute("POST", `/v1beta/models/${model}:streamGenerateContent`, model), {
    kind: "wrong-model",
  });
  assert.equal(classifyRoute("GET", "/v1beta/files", model), null, "listing files is refused");
  assert.equal(classifyRoute("DELETE", "/v1beta/files/abc", model), null, "deleting files is refused");
  assert.equal(classifyRoute("GET", "/v1beta/models", model), null);
  assert.equal(classifyRoute("POST", `/v1beta/models/${model}:embedContent`, model), null);
  assert.equal(classifyRoute("GET", "/v1beta/files/../models", model), null);
});

test("functionPath strips the function prefix and decodes an encoded colon", () => {
  assert.equal(functionPath(`/gemini/v1beta/models/${DEFAULT_MODEL}%3AgenerateContent`), `/v1beta/models/${DEFAULT_MODEL}:generateContent`);
  assert.equal(functionPath("/functions/v1/gemini/upload/v1beta/files"), "/upload/v1beta/files");
  assert.equal(functionPath("/gemini"), "/");
  assert.equal(functionPath("/geminiX/v1beta/files/a"), "/geminiX/v1beta/files/a");
});

test("a critique request passes through with output tokens capped and tools removed", () => {
  const result = sanitizeGenerateBody({
    contents: [{ role: "user", parts: [videoPart, { text: "Grade this." }] }],
    generationConfig: {
      responseMimeType: "application/json",
      maxOutputTokens: 999999,
      candidateCount: 8,
      thinkingConfig: { thinkingLevel: "LOW" },
    },
    tools: [{ googleSearch: {} }],
    toolConfig: { functionCallingConfig: { mode: "ANY" } },
    cachedContent: "cachedContents/someone-else",
  });
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.body).sort(), ["contents", "generationConfig"]);
  assert.equal(result.body.generationConfig.maxOutputTokens, DEFAULT_LIMITS.maxOutputTokens);
  assert.equal(result.body.generationConfig.candidateCount, undefined);
  assert.equal(result.body.generationConfig.responseMimeType, "application/json");
  assert.equal(result.body.contents[0].parts[0].mediaProcessing, "STATIC");
});

test("a request with no output cap gets the server's cap", () => {
  const result = sanitizeGenerateBody({ contents: [{ parts: [{ text: "Give me a question." }] }] });
  assert.equal(result.ok, true);
  assert.equal(result.body.generationConfig.maxOutputTokens, DEFAULT_LIMITS.maxOutputTokens);
});

test("a follow-up chat keeps its system instruction and history", () => {
  const result = sanitizeGenerateBody({
    contents: [
      { role: "user", parts: [videoPart, { text: "Grade this." }] },
      { role: "model", parts: [{ text: "{\"summary\":\"ok\"}", thoughtSignature: "abc" }] },
      { role: "user", parts: [{ text: "How was my pacing?" }] },
    ],
    systemInstruction: { role: "user", parts: [{ text: "You are Critiqify's interview coach." }] },
    generationConfig: { temperature: 0.4 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.body.systemInstruction.parts[0].text, "You are Critiqify's interview coach.");
  assert.equal(result.body.contents.length, 3);
});

test("requests that would turn the proxy into a general-purpose Gemini endpoint are refused", () => {
  const refuse = (body, pattern) => {
    const result = sanitizeGenerateBody(body);
    assert.equal(result.ok, false);
    assert.match(result.message, pattern);
  };
  refuse(null, /JSON object/);
  refuse({ contents: [] }, /non-empty/);
  refuse({ contents: [{ parts: [{ inlineData: { mimeType: "image/png", data: "AAAA" } }] }] }, /Only video/);
  refuse({ contents: [{ parts: [{ fileData: { fileUri: "https://www.youtube.com/watch?v=x" } }] }] }, /uploaded through Critiqify/);
  refuse({ contents: [{ parts: [{ functionCall: { name: "x", args: {} } }] }] }, /Tool calls/);
  refuse({ contents: [{ role: "system", parts: [{ text: "hi" }] }] }, /role/);
  refuse(
    { contents: [{ parts: [{ text: "x".repeat(DEFAULT_LIMITS.maxTextChars + 1) }] }] },
    /characters of text/,
  );
  refuse(
    { contents: Array.from({ length: DEFAULT_LIMITS.maxTurns + 1 }, () => ({ parts: [{ text: "hi" }] })) },
    /turns/,
  );
  const tooBig = "A".repeat(Math.ceil((DEFAULT_LIMITS.maxInlineBytes * 4) / 3) + 8);
  refuse({ contents: [{ parts: [{ inlineData: { mimeType: "video/webm", data: tooBig } }] }] }, /too large/);
});

test("uploaded Gemini files can be referenced", () => {
  const result = sanitizeGenerateBody({
    contents: [{ parts: [{ fileData: { fileUri: `${FILE_URI_PREFIX}abc`, mimeType: "video/webm" } }] }],
  });
  assert.equal(result.ok, true);
});

test("upload starts must declare a video under the size cap", () => {
  const start = (overrides = {}) =>
    validateUploadStart(
      headers({
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": "1048576",
        "X-Goog-Upload-Header-Content-Type": "video/webm;codecs=vp9,opus",
        ...overrides,
      }),
    );
  assert.deepEqual(start(), { ok: true, size: 1048576, mimeType: "video/webm" });
  assert.equal(start({ "X-Goog-Upload-Header-Content-Type": "application/pdf" }).ok, false);
  assert.equal(start({ "X-Goog-Upload-Header-Content-Length": "0" }).ok, false);
  assert.equal(start({ "X-Goog-Upload-Header-Content-Length": "abc" }).ok, false);
  assert.equal(start({ "X-Goog-Upload-Command": "upload, finalize" }).ok, false);
  const tooBig = start({ "X-Goog-Upload-Header-Content-Length": String(DEFAULT_LIMITS.maxUploadBytes + 1) });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.status, 413);
});

test("the upload session URL must be Gemini's and never carries a key", () => {
  assert.equal(
    sanitizeUploadUrl("https://generativelanguage.googleapis.com/upload/v1beta/files?key=AIzaSECRET&upload_id=xyz"),
    "https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=xyz",
  );
  assert.equal(sanitizeUploadUrl("https://evil.example/upload/v1beta/files?upload_id=xyz"), "");
  assert.equal(sanitizeUploadUrl("https://generativelanguage.googleapis.com/v1beta/files"), "");
  assert.equal(sanitizeUploadUrl(null), "");
});

test("display names are trimmed, stripped of control characters, and bounded", () => {
  assert.equal(sanitizeDisplayName({ file: { displayName: "answer\u0000\n.webm" } }), "answer.webm");
  assert.equal(sanitizeDisplayName({ file: { displayName: "x".repeat(500) } }).length, 120);
  assert.equal(sanitizeDisplayName({}), "interview-answer");
});

test("rate-limit rules cover the user by hour and day plus a global daily budget", () => {
  const rules = rateLimitRules("generate", "user-1");
  assert.deepEqual(
    rules.map(({ subject, bucket, window, limit }) => ({ subject, bucket, window, limit })),
    [
      { subject: "user:user-1", bucket: `generate:${HOUR_SECONDS}`, window: HOUR_SECONDS, limit: DEFAULT_LIMITS.generatePerHour },
      { subject: "user:user-1", bucket: `generate:${DAY_SECONDS}`, window: DAY_SECONDS, limit: DEFAULT_LIMITS.generatePerDay },
      { subject: "global", bucket: `generate:${DAY_SECONDS}`, window: DAY_SECONDS, limit: DEFAULT_LIMITS.generateGlobalPerDay },
    ],
  );
  // Hour and day counters must never share a row, or midnight would double count.
  assert.equal(new Set(rules.map((rule) => `${rule.subject}|${rule.bucket}`)).size, rules.length);
  assert.equal(rateLimitRules("upload", "u").length, 3);
  assert.equal(rateLimitRules("poll", "u").length, 1);
  assert.deepEqual(rateLimitRules("unknown", "u"), []);
});

test("limit messages say which limit was hit and when it resets", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  const [hourly, daily, global] = rateLimitRules("generate", "u");
  assert.equal(
    limitMessage(hourly, "2026-11-20T12:12:30Z", now),
    "You've reached Critiqify's limit of 40 Gemini requests per hour. Try again in 13 minutes.",
  );
  assert.match(limitMessage(daily, "2026-11-21T00:00:00Z", now), /200 Gemini requests per day\. Try again in 12 hours/);
  assert.match(limitMessage(global, "2026-11-21T00:00:00Z", now), /shared daily budget/);
});

test("limits can be raised or lowered with secrets, and bad values are ignored", () => {
  const limits = readLimits((name) => ({ LIMIT_GENERATE_PER_HOUR: "5", LIMIT_UPLOAD_PER_DAY: "-3", LIMIT_POLL_PER_HOUR: "abc" })[name]);
  assert.equal(limits.generatePerHour, 5);
  assert.equal(limits.uploadPerDay, DEFAULT_LIMITS.uploadPerDay);
  assert.equal(limits.pollPerHour, DEFAULT_LIMITS.pollPerHour);
});

test("CORS answers only allowlisted origins", () => {
  const allowed = parseAllowedOrigins("https://critiqify.example/, https://preview.example");
  assert.deepEqual(allowed, ["https://critiqify.example", "https://preview.example"]);
  assert.deepEqual(parseAllowedOrigins(""), [...DEFAULT_ALLOWED_ORIGINS]);

  const ok = corsHeaders("https://critiqify.example", allowed, "authorization, content-type, bad header!");
  assert.equal(ok["Access-Control-Allow-Origin"], "https://critiqify.example");
  assert.equal(ok["Access-Control-Allow-Headers"], "authorization, content-type");
  assert.match(ok["Access-Control-Expose-Headers"], /x-goog-upload-url/);

  assert.equal(corsHeaders("https://evil.example", allowed, ""), null);
  assert.deepEqual(corsHeaders(null, allowed, ""), {}, "non-browser callers still need a session");
  assert.ok(corsHeaders("https://anything.example", ["*"], ""));
});

test("bearerToken reads only a Bearer authorization header", () => {
  assert.equal(bearerToken("Bearer abc.def.ghi"), "abc.def.ghi");
  assert.equal(bearerToken("bearer   abc"), "abc");
  assert.equal(bearerToken("Basic abc"), "");
  assert.equal(bearerToken(null), "");
});
