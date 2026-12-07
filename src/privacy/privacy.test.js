import assert from "node:assert/strict";
import test from "node:test";
import { SCORE_STORAGE_KEY } from "../practice/practiceStats.js";
import { CONSENT_KEY, CONSENT_VERSION, clearConsent, hasConsent, readConsent, recordConsent } from "./consent.js";
import { DELETE_ALL_COPY, deleteMyData } from "./deleteMyData.js";

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    has: (key) => values.has(key),
  };
}

const blockedStorage = {
  getItem() {
    throw new Error("blocked");
  },
  setItem() {
    throw new Error("blocked");
  },
  removeItem() {
    throw new Error("blocked");
  },
};

test("consent is remembered per browser and versioned", () => {
  const storage = memoryStorage();
  assert.equal(hasConsent(storage), false);
  assert.equal(recordConsent(storage, new Date("2026-12-06T12:00:00Z")), true);
  assert.equal(hasConsent(storage), true);
  assert.deepEqual(readConsent(storage), { version: CONSENT_VERSION, acceptedAt: "2026-12-06T12:00:00.000Z" });

  storage.setItem(CONSENT_KEY, JSON.stringify({ version: CONSENT_VERSION - 1, acceptedAt: "2026-01-01" }));
  assert.equal(hasConsent(storage), false, "an older notice has to be accepted again");

  clearConsent(storage);
  assert.equal(hasConsent(storage), false);
});

test("consent fails safe when storage is blocked or corrupt", () => {
  assert.equal(hasConsent(blockedStorage), false);
  assert.equal(recordConsent(blockedStorage), false);
  assert.doesNotThrow(() => clearConsent(blockedStorage));
  assert.equal(hasConsent(memoryStorage({ [CONSENT_KEY]: "{not json" })), false);
  assert.equal(hasConsent(null), false);
});

const UID = "5b1c7e9a-0000-4000-8000-000000000001";

function fakeClient({ files = [], rows = 2, session = true, failList, failRemove, failRows } = {}) {
  const calls = [];
  const stored = new Set(files.map((name) => `${UID}/${name}`));
  const client = {
    calls,
    stored,
    auth: {
      getSession: async () => ({ data: { session: session ? { user: { id: UID } } : null } }),
      signOut: async () => {
        calls.push(["signOut"]);
        return { error: null };
      },
    },
    storage: {
      from(bucket) {
        return {
          list: async (folder, { limit, offset }) => {
            calls.push(["list", bucket, folder, offset]);
            if (failList) return { data: null, error: { message: "nope" } };
            const names = [...stored].map((path) => path.split("/")[1]).sort();
            const page = names.slice(offset, offset + limit).map((name) => ({ id: `id-${name}`, name }));
            return { data: page, error: null };
          },
          remove: async (paths) => {
            calls.push(["remove", bucket, paths.length]);
            if (failRemove) return { data: null, error: { message: "nope" } };
            for (const path of paths) {
              assert.ok(path.startsWith(`${UID}/`), "only the user's own folder is removed");
              stored.delete(path);
            }
            return { data: paths.map((name) => ({ name })), error: null };
          },
        };
      },
    },
    from(table) {
      return {
        delete: () => ({
          eq: (column, value) => ({
            select: async () => {
              calls.push(["deleteRows", table, column, value]);
              if (failRows) return { data: null, error: { message: "nope" } };
              return { data: Array.from({ length: rows }, (_, id) => ({ id })), error: null };
            },
          }),
        }),
      };
    },
  };
  return client;
}

test("delete all my data removes every recording, every log, local data, and the session", async () => {
  const files = Array.from({ length: 230 }, (_, index) => `take-${String(index).padStart(3, "0")}.webm`);
  const client = fakeClient({ files, rows: 230 });
  const storage = memoryStorage({ [SCORE_STORAGE_KEY]: "[]", [CONSENT_KEY]: "{}", other: "keep" });

  const result = await deleteMyData({ client, storage });

  assert.deepEqual(result, { ok: true, removedFiles: 230, removedRows: 230, message: DELETE_ALL_COPY.done });
  assert.equal(client.stored.size, 0);
  assert.equal(client.calls.filter(([name]) => name === "list").length, 3, "lists in pages of 100");
  assert.equal(client.calls.filter(([name]) => name === "remove").length, 3, "removes in batches of 100");
  assert.deepEqual(client.calls.find(([name]) => name === "deleteRows"), ["deleteRows", "videos", "user_id", UID]);
  assert.equal(client.calls.at(-1)[0], "signOut", "signs out last");
  assert.equal(storage.has(SCORE_STORAGE_KEY), false);
  assert.equal(storage.has(CONSENT_KEY), false);
  assert.equal(storage.has("other"), true, "unrelated keys stay");
});

test("if recordings can't be deleted, logs, local data, and the session are left alone", async () => {
  for (const options of [{ failList: true }, { failRemove: true }]) {
    const client = fakeClient({ files: ["a.webm"], ...options });
    const storage = memoryStorage({ [SCORE_STORAGE_KEY]: "[]" });
    const result = await deleteMyData({ client, storage });
    assert.equal(result.ok, false);
    assert.equal(result.message, DELETE_ALL_COPY.filesFailed);
    assert.equal(client.calls.some(([name]) => name === "deleteRows" || name === "signOut"), false);
    assert.equal(storage.has(SCORE_STORAGE_KEY), true);
  }
});

test("if logs can't be deleted after the recordings, the person is told to retry", async () => {
  const client = fakeClient({ files: ["a.webm"], failRows: true });
  const result = await deleteMyData({ client, storage: memoryStorage() });
  assert.equal(result.ok, false);
  assert.equal(result.removedFiles, 1);
  assert.equal(result.message, DELETE_ALL_COPY.rowsFailed);
  assert.equal(client.calls.some(([name]) => name === "signOut"), false);
});

test("a browser that never signed in only clears local data", async () => {
  const client = fakeClient({ session: false });
  const storage = memoryStorage({ [SCORE_STORAGE_KEY]: "[]" });
  const result = await deleteMyData({ client, storage });
  assert.equal(result.ok, true);
  assert.deepEqual(client.calls, []);
  assert.equal(storage.has(SCORE_STORAGE_KEY), false);
});
