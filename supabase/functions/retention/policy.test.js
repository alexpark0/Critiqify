import assert from "node:assert/strict";
import test from "node:test";
import { RECORDING_RETENTION_DAYS } from "../../../src/lib/supabaseConfig.js";
import { DEFAULT_RETENTION_DAYS, chunk, parseRetentionDays, retentionCutoff } from "./policy.js";

test("retention defaults to the 30 days the app tells people about", () => {
  assert.equal(DEFAULT_RETENTION_DAYS, RECORDING_RETENTION_DAYS);
  assert.equal(parseRetentionDays(undefined), 30);
  assert.equal(parseRetentionDays(""), 30);
});

test("RETENTION_DAYS accepts whole days and ignores nonsense", () => {
  assert.equal(parseRetentionDays("7"), 7);
  assert.equal(parseRetentionDays("0"), 30);
  assert.equal(parseRetentionDays("-5"), 30);
  assert.equal(parseRetentionDays("1.5"), 30);
  assert.equal(parseRetentionDays("forever"), 30);
  assert.equal(parseRetentionDays("99999"), 30);
});

test("the cutoff is exactly that many days before now", () => {
  const now = new Date("2026-12-31T04:17:00Z");
  assert.equal(retentionCutoff(now, 30).toISOString(), "2026-12-01T04:17:00.000Z");
});

test("removals are batched", () => {
  const names = Array.from({ length: 250 }, (_, index) => `u/${index}.webm`);
  assert.deepEqual(chunk(names, 100).map((batch) => batch.length), [100, 100, 50]);
  assert.deepEqual(chunk([], 100), []);
});
