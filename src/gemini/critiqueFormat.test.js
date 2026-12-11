import assert from "node:assert/strict";
import test from "node:test";
import {
  CATEGORY_ORDER,
  CritiqueError,
  FILE_API_MAX_BYTES,
  INLINE_VIDEO_MAX_BYTES,
  buildCritiquePrompt,
  critiqueResponseSchema,
  deliveryMode,
  isFileNotReadyError,
  isRetryableGeminiError,
  missingKeyMessage,
  mockChatReply,
  mockCritique,
  describeGenerateResult,
  nextPollDelayMs,
  normalizeFileState,
  normalizeVideoMimeType,
  parseCritique,
  readGenerateResult,
  rejectedKeyMessage,
  titleForKind,
  toCritiqueError,
  unwrapGeminiFile,
} from "./critiqueFormat.js";

test("deliveryMode uses inline data for small clips and the Files API after that", () => {
  assert.equal(deliveryMode(0), "inline");
  assert.equal(deliveryMode(INLINE_VIDEO_MAX_BYTES), "inline");
  assert.equal(deliveryMode(INLINE_VIDEO_MAX_BYTES + 1), "files");
  assert.equal(deliveryMode(FILE_API_MAX_BYTES), "files");
  assert.equal(deliveryMode(FILE_API_MAX_BYTES + 1), "too-large");
  assert.equal(deliveryMode(Number.NaN), "too-large");
});

test("normalizeFileState does not treat a missing state as ready", () => {
  assert.equal(normalizeFileState(undefined), "PENDING");
  assert.equal(normalizeFileState(""), "PENDING");
  assert.equal(normalizeFileState("STATE_UNSPECIFIED"), "PENDING");
  assert.equal(normalizeFileState("processing"), "PROCESSING");
  assert.equal(normalizeFileState("ACTIVE"), "ACTIVE");
  assert.equal(normalizeFileState({ name: "FAILED" }), "FAILED");
});

test("unwrapGeminiFile reads a nested upload payload", () => {
  const file = { name: "files/abc", state: "PROCESSING", uri: "https://example/files/abc" };
  assert.equal(unwrapGeminiFile({ file }), file);
  assert.equal(unwrapGeminiFile(file), file);
});

test("poll delay backs off and then stays at eight seconds", () => {
  assert.equal(nextPollDelayMs(0), 1000);
  assert.equal(nextPollDelayMs(1000), 2000);
  assert.equal(nextPollDelayMs(4000), 8000);
  assert.equal(nextPollDelayMs(8000), 8000);
});

test("retryable Gemini errors are 429 and 5xx, not a normal 400", () => {
  const busy = Object.assign(new Error("unavailable"), { status: 503 });
  const limited = Object.assign(new Error("slow down"), { status: 429 });
  const badRequest = Object.assign(new Error("invalid json"), { status: 400 });
  assert.equal(isRetryableGeminiError(busy), true);
  assert.equal(isRetryableGeminiError(limited), true);
  assert.equal(isRetryableGeminiError(badRequest), false);
  assert.equal(
    isFileNotReadyError(new Error("File is not in an ACTIVE state and still processing")),
    true,
  );
  assert.equal(isFileNotReadyError(badRequest), false);
});

test("buildCritiquePrompt includes the sample question when one is shown", () => {
  const withQuestion = buildCritiquePrompt("Tell me about a bug you fixed.");
  assert.match(withQuestion, /Tell me about a bug you fixed/);
  assert.match(withQuestion, /Cadence \(pacing\)/);
  assert.match(withQuestion, /Eye contact/);
  assert.match(withQuestion, /Filler words/);
  assert.match(withQuestion, /Intonation/);

  const withoutQuestion = buildCritiquePrompt("  ");
  assert.match(withoutQuestion, /No practice question was provided/);
  assert.doesNotMatch(withoutQuestion, /Tell me about/);
});

test("buildCritiquePrompt keeps the four delivery categories when interview context is included", () => {
  const prompt = buildCritiquePrompt("Walk me through a valuation.", "The candidate is preparing for Finance interviews.");
  assert.match(prompt, /Finance interviews/);
  assert.match(prompt, /Do not add categories/);
  assert.match(prompt, /Cadence \(pacing\)/);
  assert.match(prompt, /Eye contact/);
  assert.match(prompt, /Filler words/);
  assert.match(prompt, /Intonation/);
  assert.match(prompt, /Walk me through a valuation/);
  assert.equal(buildCritiquePrompt("Why this role?").includes("Finance"), false);
});

test("response schema requires the four critique categories", () => {
  assert.deepEqual(
    critiqueResponseSchema.properties.categories.items.properties.name.enum,
    CATEGORY_ORDER,
  );
  assert.deepEqual(critiqueResponseSchema.required, [
    "summary",
    "addressedQuestion",
    "categories",
  ]);
});

test("parseCritique accepts JSON, fences, and a shuffled category list", () => {
  const critique = mockCritique("How would you debug a slow endpoint?");
  const shuffled = {
    ...critique,
    categories: [...critique.categories].reverse(),
  };
  const parsed = parseCritique(`\`\`\`json\n${JSON.stringify(shuffled)}\n\`\`\``);
  assert.deepEqual(
    parsed.categories.map((category) => category.name),
    CATEGORY_ORDER,
  );
  assert.match(parsed.addressedQuestion, /slow endpoint/);
  assert.equal(parsed.categories[0].grade, "B");
});

test("parseCritique rejects a response that drops a category", () => {
  const critique = mockCritique("");
  critique.categories = critique.categories.slice(0, 3);
  assert.throws(() => parseCritique(critique), (error) => {
    assert.equal(error instanceof CritiqueError, true);
    assert.equal(error.kind, "model");
    return true;
  });
});

test("mock critique without a question leaves addressedQuestion empty", () => {
  const critique = mockCritique("");
  assert.equal(critique.addressedQuestion, "");
  assert.equal(critique.categories.length, 4);
});

test("mock chat reply stays on this recording and the critique", () => {
  const critique = mockCritique("Tell me about a bug.");
  const reply = mockChatReply("How do I cut the fillers at the start?", critique);
  assert.match(reply, /0:11/);
  assert.match(reply, /How do I cut the fillers at the start/);
  assert.match(reply, /recording/);
});

test("toCritiqueError distinguishes a bad key, an abort, and a model failure", () => {
  const expired = toCritiqueError(
    Object.assign(new Error("API key expired. Please renew the API key."), {
      status: 400,
    }),
  );
  assert.equal(expired.kind, "auth");
  assert.match(expired.message, /expired/);

  const invalid = toCritiqueError(
    new Error("[400 Bad Request] API key not valid. Please pass a valid API key."),
  );
  assert.equal(invalid.kind, "auth");

  const aborted = toCritiqueError(
    Object.assign(new Error("The operation was aborted"), { name: "AbortError" }),
  );
  assert.equal(aborted.kind, "aborted");

  const model = toCritiqueError(new Error("Model is overloaded"));
  assert.equal(model.kind, "model");
  assert.match(model.message, /temporarily unavailable/i);
  assert.equal(model.retryable, true);

  const missingModel = toCritiqueError(
    Object.assign(
      new Error(
        JSON.stringify({
          error: {
            code: 404,
            message: "models/gemini-3.5-flash-lite is not found for API version v1beta, or is not supported for generateContent. Call ListModels to see the list of available models.",
            status: "NOT_FOUND",
          },
        }),
      ),
      { status: 404 },
    ),
  );
  assert.equal(missingModel.kind, "model_missing");
  assert.equal(missingModel.retryable, false);
  assert.match(missingModel.message, /gemini-3\.5-flash-lite/);
  assert.match(missingModel.message, /not found/);
  assert.match(missingModel.detail, /HTTP 404/);

  const limited = toCritiqueError(
    Object.assign(
      new Error(
        JSON.stringify({
          error: {
            code: 429,
            message: "You exceeded your current quota, please check your plan and billing details.",
            status: "RESOURCE_EXHAUSTED",
          },
        }),
      ),
      { status: 429 },
    ),
  );
  assert.equal(limited.kind, "quota");
  assert.equal(limited.retryable, true);
  assert.match(limited.message, /rate-limited/);
  assert.match(limited.message, /quota/);

  const rejected = toCritiqueError(
    Object.assign(new Error("Request contains an invalid argument."), { status: 400 }),
  );
  assert.equal(rejected.kind, "model");
  assert.equal(rejected.retryable, false);
  assert.match(rejected.message, /invalid argument/);

  const preserved = new CritiqueError("upload", "upload failed");
  assert.equal(toCritiqueError(preserved), preserved);
});

test("normalizeVideoMimeType drops codec parameters Gemini does not list", () => {
  assert.equal(normalizeVideoMimeType("video/webm;codecs=vp9,opus"), "video/webm");
  assert.equal(normalizeVideoMimeType("VIDEO/WEBM; codecs=vp8"), "video/webm");
  assert.equal(normalizeVideoMimeType("video/mp4"), "video/mp4");
  assert.equal(normalizeVideoMimeType(""), "video/webm");
  assert.equal(normalizeVideoMimeType("application/octet-stream"), "video/webm");
});

test("readGenerateResult treats a cut-off reply as retryable and a safety block as final", () => {
  const truncated = readGenerateResult({
    candidates: [
      {
        finishReason: "MAX_TOKENS",
        content: {
          parts: [
            { thought: true, text: "planning the grades" },
            { text: '{"summary":' },
          ],
        },
      },
    ],
    usageMetadata: { thoughtsTokenCount: 4000, candidatesTokenCount: 12 },
  });
  assert.equal(truncated.retryable, true);
  assert.equal(truncated.blocked, false);
  assert.equal(truncated.text, '{"summary":');
  assert.equal(truncated.thoughtsTokenCount, 4000);
  const described = describeGenerateResult(truncated, "The model did not return a complete critique.");
  assert.match(described, /MAX_TOKENS/);
  assert.match(described, /thoughtsTokenCount: 4000/);
  assert.doesNotMatch(described, /planning the grades/);

  const blocked = readGenerateResult({
    promptFeedback: { blockReason: "SAFETY" },
    candidates: [{ finishReason: "SAFETY", content: { parts: [] } }],
  });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.retryable, false);

  const empty = readGenerateResult({ candidates: [] });
  assert.equal(empty.text, "");
  assert.equal(empty.retryable, true);
  assert.equal(empty.blocked, false);
});

test("parseCritique rounds a decimal score and accepts a grade suffix or a single tip", () => {
  const source = mockCritique("Tell me about a bug.");
  source.categories[0] = {
    ...source.categories[0],
    grade: "B+",
    score: 7.5,
    tips: "Pause after the problem.",
  };
  const parsed = parseCritique(source);
  assert.equal(parsed.categories[0].grade, "B");
  assert.equal(parsed.categories[0].score, 8);
  assert.deepEqual(parsed.categories[0].tips, ["Pause after the problem."]);
});

test("parseCritique reads a JSON object surrounded by extra text", () => {
  const critique = mockCritique("How would you debug a slow endpoint?");
  const wrapped = `Here is the critique:\n${JSON.stringify(critique)}\nDone.`;
  const parsed = parseCritique(wrapped);
  assert.equal(parsed.categories.length, 4);
  assert.match(parsed.addressedQuestion, /slow endpoint/);
});

test("parseCritique marks invalid JSON as retryable and keeps a snippet", () => {
  assert.throws(
    () => parseCritique("not-json {"),
    (error) => {
      assert.equal(error instanceof CritiqueError, true);
      assert.equal(error.retryable, true);
      assert.match(error.detail, /not valid JSON/);
      assert.match(error.detail, /not-json/);
      return true;
    },
  );
});

test("key messages point at AI Studio and the server's GEMINI_API_KEY secret", () => {
  assert.match(missingKeyMessage("requesting a critique"), /GEMINI_API_KEY/);
  assert.match(missingKeyMessage("requesting a critique"), /supabase secrets set/);
  assert.match(missingKeyMessage("requesting a critique"), /aistudio\.google\.com\/apikey/);
  assert.doesNotMatch(missingKeyMessage("requesting a critique"), /VITE_/);
  assert.match(rejectedKeyMessage(), /invalid or expired/);
  assert.doesNotMatch(rejectedKeyMessage(), /VITE_/);
  assert.equal(titleForKind("missing_key"), "Gemini API key needed");
  assert.equal(titleForKind("upload"), "Upload failed");
  assert.equal(titleForKind("quota"), "Gemini rate limit");
  assert.equal(titleForKind("model_missing"), "Gemini model not available");
});

function proxyError(status, code, message) {
  // Same shape the Gemini SDK throws: the JSON body as the message.
  return Object.assign(
    new Error(JSON.stringify({ error: { code: status, status: code, message } })),
    { status },
  );
}

test("the proxy's rate limit is its own kind, keeps the server's wording, and is not retried", () => {
  const error = proxyError(
    429,
    "CRITIQIFY_LIMIT",
    "You've reached Critiqify's limit of 40 Gemini requests per hour. Try again in 12 minutes.",
  );
  const parsed = toCritiqueError(error);
  assert.equal(parsed.kind, "limit");
  assert.equal(parsed.retryable, false);
  assert.match(parsed.message, /40 Gemini requests per hour/);
  assert.equal(isRetryableGeminiError(error), false);
  assert.equal(titleForKind("limit"), "Usage limit reached");
});

test("a Gemini 429 is still a retryable quota error, not the proxy limit", () => {
  const error = Object.assign(
    new Error(JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded." } })),
    { status: 429 },
  );
  assert.equal(toCritiqueError(error).kind, "quota");
  assert.equal(isRetryableGeminiError(error), true);
});

test("a missing or expired session asks for a reload instead of blaming the API key", () => {
  const parsed = toCritiqueError(proxyError(401, "CRITIQIFY_SESSION", "Your Critiqify session is missing or expired."));
  assert.equal(parsed.kind, "session");
  assert.match(parsed.message, /Reload the page/);
  assert.equal(titleForKind("session"), "Session expired");
});

test("a server without GEMINI_API_KEY reads as a missing key, and a refused request is final", () => {
  const config = toCritiqueError(proxyError(500, "CRITIQIFY_CONFIG", "No key."));
  assert.equal(config.kind, "missing_key");
  assert.equal(config.retryable, false);

  const refused = toCritiqueError(proxyError(400, "CRITIQIFY_REJECTED", "Tool calls are not available through Critiqify."));
  assert.equal(refused.kind, "model");
  assert.equal(refused.retryable, false);
  assert.match(refused.message, /Tool calls are not available/);
});
