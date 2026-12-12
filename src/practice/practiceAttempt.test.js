import assert from "node:assert/strict";
import test from "node:test";
import { SCORE_STORAGE_KEY } from "./practiceStats.js";
import { mockCritique } from "../gemini/critiqueFormat.js";
import {
  ATTEMPT_STORAGE_KEY,
  attemptMatchesContext,
  attemptReducer,
  choiceMatchesAttempt,
  createMemoryBlobStore,
  critiqueRunKey,
  emptyAttemptState,
  forgetPersistedAttempt,
  normalizeAttemptRecord,
  questionReplacesAttempt,
  readAttemptRecord,
  recordFromState,
  searchForAttempt,
  writeAttemptRecord,
} from "./practiceAttempt.js";

function memory() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

const interview = { kind: "field", fieldId: "behavioral", jobDescription: "" };

function remembered() {
  return attemptReducer(emptyAttemptState(), {
    type: "remember",
    recordingId: "12-12-2026-10.00.00",
    question: "Tell me about a time you led a project.",
    notes: "",
    interview,
    videoName: "12-12-2026-10.00.00.webm",
    videoType: "video/webm",
  });
}

test("an attempt record keeps the prompt, critique, and coach thread", () => {
  const critique = mockCritique("Tell me about a time you led a project.");
  const storage = memory();
  const written = writeAttemptRecord(
    {
      interview,
      recordingId: "12-12-2026-10.00.00",
      question: "Tell me about a time you led a project.",
      notes: "Pause before the result.",
      activeCategory: "cadence",
      videoName: "take.webm",
      videoType: "video/webm",
      status: "ready",
      phase: "grade",
      critique,
      messages: [
        { id: "u1", role: "user", text: "Why that score?" },
        { id: "m1", role: "model", text: "The middle rushed." },
      ],
      draft: "What should I try?",
    },
    storage,
  );
  assert.equal(written.critique.summary, critique.summary);
  assert.equal(written.critique.addressedQuestion, critique.addressedQuestion);
  assert.equal(written.messages.length, 2);
  assert.deepEqual(readAttemptRecord(storage), written);
  assert.equal(storage.getItem(SCORE_STORAGE_KEY), null);
  const parsed = JSON.parse(storage.getItem(ATTEMPT_STORAGE_KEY));
  assert.equal(Object.hasOwn(parsed, "scores"), false);
});

test("corrupt, score-like, and unknown attempt records are ignored", () => {
  const storage = memory();
  assert.equal(readAttemptRecord(storage), null);
  storage.setItem(ATTEMPT_STORAGE_KEY, "{");
  assert.equal(readAttemptRecord(storage), null);
  storage.setItem(
    ATTEMPT_STORAGE_KEY,
    JSON.stringify({
      id: "12-12-2026-10.00.00",
      scores: { average: 6 },
      url: "https://cdn.example/a.webm",
    }),
  );
  assert.equal(readAttemptRecord(storage), null);
  storage.setItem(
    ATTEMPT_STORAGE_KEY,
    JSON.stringify({ version: 2, recordingId: "x", interview }),
  );
  assert.equal(readAttemptRecord(storage), null);
  assert.equal(
    normalizeAttemptRecord({
      interview: { kind: "field", fieldId: "missing" },
      recordingId: "12-12-2026-10.00.00",
    }),
    null,
  );
});

test("a loading attempt stays loading, and a ready one without a critique is resumed", () => {
  const loading = normalizeAttemptRecord({
    interview,
    recordingId: "12-12-2026-10.00.00",
    status: "loading",
    phase: "process",
    question: "Walk me through a bug.",
  });
  assert.equal(loading.status, "loading");
  assert.equal(loading.phase, "process");
  assert.equal(loading.critique, null);
  const resumed = normalizeAttemptRecord({
    interview,
    recordingId: "12-12-2026-10.00.00",
    status: "ready",
    question: "Walk me through a bug.",
  });
  assert.equal(resumed.status, "loading");
});

test("returning to practice restores the field or job description in the URL", () => {
  assert.equal(searchForAttempt("", { interview }), "?field=behavioral");
  assert.equal(
    searchForAttempt("?demo=1", {
      interview: { kind: "field", fieldId: "software", jobDescription: "" },
    }),
    "?demo=1&field=software",
  );
  assert.equal(
    searchForAttempt("?other=1", {
      interview: { kind: "jd", fieldId: "", jobDescription: "Analyst role" },
    }),
    "?other=1&jd=1",
  );
  assert.equal(searchForAttempt("?field=finance", { interview: null }), "");
});

test("a saved choice matches only the same field or the same job description", () => {
  const context = {
    kind: "field",
    field: { id: "behavioral" },
    jobDescription: "",
  };
  assert.equal(attemptMatchesContext({ interview }, context), true);
  assert.equal(
    attemptMatchesContext(
      { interview },
      { kind: "field", field: { id: "software" }, jobDescription: "" },
    ),
    false,
  );
  const jd = { kind: "jd", fieldId: "", jobDescription: "Analyst role" };
  assert.equal(
    choiceMatchesAttempt(jd, { kind: "jd", jobDescription: " Analyst role " }),
    true,
  );
  assert.equal(
    choiceMatchesAttempt(jd, { kind: "jd", jobDescription: "Other role" }),
    false,
  );
  assert.equal(
    choiceMatchesAttempt(interview, { kind: "field", fieldId: "behavioral" }),
    true,
  );
  assert.equal(
    choiceMatchesAttempt(interview, { kind: "field", fieldId: "software" }),
    false,
  );
});

test("a new question, discard, or save drops the stored take and not the score log", () => {
  assert.equal(questionReplacesAttempt("Same?", "Same?", true), false);
  assert.equal(questionReplacesAttempt("Same?", "Next?", true), true);
  assert.equal(questionReplacesAttempt("Same?", "Next?", false), false);

  const storage = memory();
  storage.setItem(SCORE_STORAGE_KEY, "[]");
  const blobs = createMemoryBlobStore();
  const critique = mockCritique("Tell me about a time you led a project.");
  let state = remembered();
  state = attemptReducer(state, { type: "critique-ready", critique });
  writeAttemptRecord(recordFromState(state), storage);
  return blobs.write(new Uint8Array([1, 2, 3])).then(async () => {
    assert.ok(await blobs.read());
    state = attemptReducer(state, { type: "clear-recording" });
    assert.equal(state.recordingId, "");
    assert.equal(recordFromState(state), null);
    await forgetPersistedAttempt(storage, blobs);
    assert.equal(storage.getItem(ATTEMPT_STORAGE_KEY), null);
    assert.equal(await blobs.read(), null);
    assert.equal(storage.getItem(SCORE_STORAGE_KEY), "[]");

    state = attemptReducer(remembered(), {
      type: "commit-save",
      saved: { id: "12-12-2026-10.00.00", url: "https://cdn.example/a.webm" },
    });
    assert.equal(state.retain, false);
    assert.equal(state.savedTake.url, "https://cdn.example/a.webm");
    assert.equal(state.recordingId, "12-12-2026-10.00.00");
    const key = critiqueRunKey({
      recordingId: state.recordingId,
      question: state.question,
      retry: state.retry,
      contextNote: "note",
      coachNote: "coach",
    });
    assert.match(key, /12-12-2026-10\.00\.00/);
    assert.match(key, /Tell me about a time you led a project\./);
  });
});
