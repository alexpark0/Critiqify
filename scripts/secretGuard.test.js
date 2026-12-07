import assert from "node:assert/strict";
import test from "node:test";
import { findExposedSecrets, findSecrets, secretGuard } from "./secretGuard.js";

// Fake values with the right shape. None of these are real credentials.
const FAKE_GOOGLE_KEY = `AIza${"x".repeat(35)}`;
const FAKE_GOOGLE_AUTH_KEY = `AQ.${"Ab1_-".repeat(10)}`;
const FAKE_SUPABASE_SECRET = `sb_secret_${"z".repeat(24)}`;

function fakeJwt(payload) {
  const encode = (value) => btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.${"s".repeat(43)}`;
}

test("findSecrets spots Google keys, Supabase secret keys, and service-role JWTs", () => {
  assert.equal(findSecrets(`const k = "${FAKE_GOOGLE_KEY}";`)[0].label, "Google API key");
  assert.equal(findSecrets(`apiKey:"${FAKE_GOOGLE_AUTH_KEY}"`)[0].label, "Google API key");
  assert.equal(findSecrets(FAKE_SUPABASE_SECRET)[0].label, "Supabase secret key");
  assert.equal(
    findSecrets(fakeJwt({ role: "service_role", iss: "supabase" }))[0].label,
    "Supabase service_role key",
  );
  assert.equal(findSecrets("-----BEGIN RSA PRIVATE KEY-----")[0].label, "private key");
});

test("findSecrets leaves public values alone", () => {
  assert.deepEqual(findSecrets("sb_publishable_mWYgc6UT2RSMdpQc8L193A_svC6fGND"), []);
  assert.deepEqual(findSecrets(fakeJwt({ role: "anon", iss: "supabase" })), []);
  assert.deepEqual(findSecrets("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAQ.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"), []);
  assert.deepEqual(findSecrets(""), []);
});

test("findSecrets never echoes a whole secret", () => {
  const [hit] = findSecrets(FAKE_GOOGLE_KEY);
  assert.ok(hit.preview.length < 10);
  assert.ok(!hit.preview.includes(FAKE_GOOGLE_KEY.slice(6)));
});

test("findExposedSecrets flags server keys in VITE_ variables and ignores the rest", () => {
  const problems = findExposedSecrets({
    VITE_API_KEY: "anything",
    VITE_SUPABASE_SECRET: "x",
    VITE_SOMETHING: FAKE_GOOGLE_KEY,
    VITE_MOCK_GEMINI: "true",
    VITE_SUPABASE_URL: "https://example.supabase.co",
    GEMINI_API_KEY: FAKE_GOOGLE_KEY,
    MODE: "development",
  });
  assert.deepEqual(
    problems.map((problem) => problem.name).sort(),
    ["VITE_API_KEY", "VITE_SOMETHING", "VITE_SUPABASE_SECRET"],
  );
  assert.deepEqual(findExposedSecrets({ VITE_API_KEY: "" }), [], "an empty legacy variable is fine");
});

test("the plugin refuses to start with a secret VITE_ variable and refuses to emit one", () => {
  const plugin = secretGuard();
  assert.throws(() => plugin.configResolved({ env: { VITE_API_KEY: FAKE_GOOGLE_KEY } }), /Refusing to start/);
  assert.doesNotThrow(() => plugin.configResolved({ env: { VITE_MOCK_GEMINI: "true" } }));

  const errors = [];
  const context = { error: (message) => errors.push(message) };
  plugin.generateBundle.call(context, {}, {
    "assets/index.js": { type: "chunk", code: `const key="${FAKE_GOOGLE_KEY}"` },
    "assets/ok.js": { type: "chunk", code: "const ok=1" },
    "logo.png": { type: "asset", source: new Uint8Array([1, 2, 3]) },
  });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /assets\/index\.js contains a Google API key/);
  assert.ok(!errors[0].includes(FAKE_GOOGLE_KEY));
});
