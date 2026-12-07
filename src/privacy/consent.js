// Remembers that this browser has seen the recording notice.
//
// Bump CONSENT_VERSION whenever the notice changes in a way people should
// see again (for example, a new place recordings are sent).

export const CONSENT_KEY = "critiqify.recordingConsent";
export const CONSENT_VERSION = 1;

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readConsent(storage = defaultStorage()) {
  try {
    const raw = storage?.getItem(CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.version !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function hasConsent(storage = defaultStorage()) {
  const consent = readConsent(storage);
  return Boolean(consent && consent.version >= CONSENT_VERSION);
}

/** Returns false when the browser blocks storage. The caller can still proceed for this visit. */
export function recordConsent(storage = defaultStorage(), now = new Date()) {
  try {
    if (!storage) return false;
    storage.setItem(CONSENT_KEY, JSON.stringify({ version: CONSENT_VERSION, acceptedAt: now.toISOString() }));
    return true;
  } catch {
    return false;
  }
}

export function clearConsent(storage = defaultStorage()) {
  try {
    storage?.removeItem(CONSENT_KEY);
  } catch {
    // Nothing to clear.
  }
}
