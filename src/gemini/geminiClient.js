import { GoogleGenAI } from "@google/genai";
import { ensureSession } from "../lib/supabase.js";
import { CritiqueError, sessionMessage } from "./critiqueFormat.js";
import { GEMINI_PROXY_URL } from "./geminiEnv.js";

const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
const GEMINI_UPLOAD_PREFIX = "https://generativelanguage.googleapis.com/upload/";

// The SDK refuses to run in a browser without an API key, so it gets a
// placeholder. The proxy ignores x-goog-api-key and adds the real key on the
// server. Never put a real Gemini key in browser code or a VITE_ variable.
const PROXY_KEY_PLACEHOLDER = "critiqify-proxy";

let accessTokenProvider = async () => (await ensureSession()).access_token;

/** Tests swap the Supabase session for a fixed token. */
export function setGeminiAccessTokenProvider(provider) {
  accessTokenProvider = provider;
}

/**
 * Per-request SDK options that carry a fresh Supabase access token. Pass the
 * result as `config.httpOptions` on every call. supabase-js refreshes the
 * token in the background, so a long chat keeps working after the first
 * token expires.
 */
export async function geminiHttpOptions() {
  let token = "";
  try {
    token = await accessTokenProvider();
  } catch (error) {
    throw new CritiqueError("session", sessionMessage(), { detail: error?.message || "" });
  }
  if (!token) throw new CritiqueError("session", sessionMessage());
  return { headers: { Authorization: `Bearer ${token}` } };
}

export function createGeminiClient() {
  return new GoogleGenAI({
    apiKey: PROXY_KEY_PLACEHOLDER,
    // Stay on the Gemini Developer API version this app was written and tested
    // against. SDK 3.x defaults to v1, and some models and file-upload calls
    // still exist only on v1beta.
    apiVersion: "v1beta",
    httpOptions: {
      baseUrl: GEMINI_PROXY_URL,
      timeout: REQUEST_TIMEOUT_MS,
      retryOptions: {
        attempts: 5,
        initialDelay: 1,
        maxDelay: 20,
        expBase: 2,
        jitter: 1,
        // 429 and 500 are left to the app's own retry loop. The proxy uses 429
        // for Critiqify's rate limit and 500 for a missing server key, and
        // retrying either here would only make the user wait for the same
        // answer.
        httpStatusCodes: [408, 502, 503, 504],
      },
    },
  });
}

async function httpError(response) {
  let text = "";
  try {
    text = await response.text();
  } catch {
    // Keep the status alone.
  }
  const error = new Error(text || `HTTP ${response.status}`);
  error.status = response.status;
  return error;
}

/**
 * Uploads a recording with the Gemini Files API resumable protocol.
 * The proxy starts the session (it needs the key and enforces the size and
 * upload limits). Google's session URL authorizes only this one upload, so
 * the bytes go straight to Google without the key or the proxy.
 */
export async function uploadVideoFile(blob, { mimeType, displayName, signal } = {}) {
  const { headers: auth } = await geminiHttpOptions();
  const start = await fetch(`${GEMINI_PROXY_URL}/upload/v1beta/files`, {
    method: "POST",
    headers: new Headers({
      ...auth,
      "Content-Type": "application/json",
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(blob.size),
      "X-Goog-Upload-Header-Content-Type": mimeType,
    }),
    body: JSON.stringify({ file: { displayName } }),
    signal,
  });
  if (!start.ok) throw await httpError(start);

  const uploadUrl = start.headers.get("x-goog-upload-url") || "";
  if (!uploadUrl.startsWith(GEMINI_UPLOAD_PREFIX)) {
    throw new Error("Gemini did not return an upload URL.");
  }

  const finish = await fetch(uploadUrl, {
    method: "POST",
    headers: new Headers({
      "X-Goog-Upload-Command": "upload, finalize",
      "X-Goog-Upload-Offset": "0",
    }),
    body: blob,
    signal,
  });
  if (!finish.ok) throw await httpError(finish);
  const status = finish.headers.get("x-goog-upload-status");
  if (status && status !== "final") {
    throw new Error("Failed to upload file: Upload status is not finalized.");
  }
  const payload = await finish.json();
  return payload?.file ?? payload;
}
