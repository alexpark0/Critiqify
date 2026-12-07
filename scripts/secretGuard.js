// Stops `vite` and `vite build` when a secret would reach the browser.
//
// Vite copies every VITE_* variable into the client bundle, and anything in
// the bundle is public. This plugin refuses to start if a VITE_ variable
// looks like a secret, and refuses to finish a build if the output contains
// one (for example, a key pasted straight into source).

const SECRET_PATTERNS = [
  { label: "Google API key", pattern: /AIza[0-9A-Za-z_-]{35}/g },
  { label: "Google API key", pattern: /\bAQ\.[0-9A-Za-z_-]{40,}/g },
  { label: "Supabase secret key", pattern: /\bsb_secret_[0-9A-Za-z_-]{16,}/g },
  { label: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
];

const JWT_PATTERN = /\beyJ[0-9A-Za-z_-]{8,}\.eyJ[0-9A-Za-z_-]{8,}\.[0-9A-Za-z_-]{8,}/g;

// Names that only ever held server secrets in this project.
const SERVER_ONLY_NAMES = new Set(["VITE_API_KEY", "VITE_GEMINI_API_KEY", "VITE_GOOGLE_API_KEY"]);
const SECRET_NAME = /(SECRET|PRIVATE|SERVICE_ROLE|PASSWORD)/i;

function decodeJwtPayload(token) {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

/** Secrets found in a string: [{ label, preview }]. Previews are redacted. */
export function findSecrets(text) {
  if (typeof text !== "string" || text.length === 0) return [];
  const found = [];
  for (const { label, pattern } of SECRET_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      found.push({ label, preview: `${match[0].slice(0, 6)}…` });
    }
  }
  for (const match of text.matchAll(JWT_PATTERN)) {
    const role = decodeJwtPayload(match[0])?.role;
    if (role === "service_role" || role === "supabase_admin") {
      found.push({ label: `Supabase ${role} key`, preview: `${match[0].slice(0, 6)}…` });
    }
  }
  return found;
}

/** VITE_ variables that must not be exposed: [{ name, reason }]. */
export function findExposedSecrets(env) {
  const problems = [];
  for (const [name, value] of Object.entries(env || {})) {
    if (!name.startsWith("VITE_")) continue;
    if (SERVER_ONLY_NAMES.has(name) && String(value ?? "").trim()) {
      problems.push({ name, reason: "holds a server-only API key" });
      continue;
    }
    if (SECRET_NAME.test(name) && String(value ?? "").trim()) {
      problems.push({ name, reason: "is named like a secret" });
      continue;
    }
    const hit = findSecrets(String(value ?? ""))[0];
    if (hit) problems.push({ name, reason: `contains a ${hit.label}` });
  }
  return problems;
}

function exposedEnvMessage(problems) {
  const lines = problems.map(({ name, reason }) => `  - ${name} ${reason}`);
  return [
    "Refusing to start: these variables would be bundled into public JavaScript.",
    ...lines,
    "",
    "Vite exposes every VITE_* variable to the browser. Remove them from .env",
    "(and from your hosting provider's environment settings). The Gemini key",
    "belongs on the server: supabase secrets set GEMINI_API_KEY=<key>",
    "If the key was ever in a deployed build, rotate it in Google AI Studio.",
  ].join("\n");
}

export function secretGuard() {
  return {
    name: "critiqify-secret-guard",
    configResolved(config) {
      const problems = findExposedSecrets(config.env);
      if (problems.length > 0) throw new Error(exposedEnvMessage(problems));
    },
    generateBundle(_options, bundle) {
      for (const [fileName, output] of Object.entries(bundle)) {
        const text =
          output.type === "chunk"
            ? output.code
            : typeof output.source === "string"
              ? output.source
              : "";
        const hit = findSecrets(text)[0];
        if (hit) {
          this.error(
            `${fileName} contains a ${hit.label} (${hit.preview}). Secrets must not ship in the client bundle.`,
          );
        }
      }
    },
  };
}
