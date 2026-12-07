import { createClient } from "@supabase/supabase-js";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./supabaseConfig.js";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

export const SESSION_ERROR_MESSAGE =
  "Couldn't start a Critiqify session. Reload the page and try again.";

let signingIn = null;

/**
 * Returns this browser's Supabase session, signing in anonymously the first
 * time. Row-level security and the Gemini proxy's rate limits are both keyed
 * to this user, so every Supabase or Gemini call waits for it.
 */
export async function ensureSession() {
  const { data, error } = await supabase.auth.getSession();
  if (!error && data?.session) return data.session;

  if (!signingIn) {
    signingIn = supabase.auth.signInAnonymously().finally(() => {
      signingIn = null;
    });
  }
  const result = await signingIn;
  if (result.error || !result.data?.session) {
    const failure = new Error(result.error?.message || SESSION_ERROR_MESSAGE);
    failure.name = "SessionError";
    throw failure;
  }
  return result.data.session;
}

export function isPolicyRejection(error) {
  const text = `${error?.message || ""} ${error?.error || ""}`.toLowerCase();
  return text.includes("row-level security") || text.includes("violates row level");
}
