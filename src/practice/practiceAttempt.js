import { fieldById, practiceSearch } from "./interviewContext.js";

export const ATTEMPT_STORAGE_KEY = "critiqify.practiceAttempt.v1";
export const ATTEMPT_DB_NAME = "critiqify.practiceAttempt";
export const ATTEMPT_BLOB_STORE = "blobs";
export const ATTEMPT_BLOB_KEY = "recording";

const STATUSES = new Set(["empty", "loading", "ready", "error"]);
const PHASES = new Set([
  "prepare",
  "upload",
  "process",
  "grade",
  "retry",
  "retry-http",
]);

function defaultSession() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function emptyAttemptState() {
  return {
    hydrated: false,
    retain: true,
    recordingId: "",
    question: "",
    notes: "",
    activeCategory: "all",
    interview: null,
    videoName: "",
    videoType: "",
    status: "empty",
    phase: "prepare",
    critique: null,
    error: null,
    messages: [],
    draft: "",
    chatStatus: "idle",
    chatError: null,
    liveReply: "",
    retry: 0,
    savedTake: null,
    leftAfterSave: false,
  };
}

function cleanText(value, max) {
  const text = typeof value === "string" ? value : "";
  return text.length > max ? text.slice(0, max) : text;
}

function cleanInterview(value) {
  if (!value || typeof value !== "object") return null;
  const kind =
    value.kind === "jd" ? "jd" : value.kind === "field" ? "field" : "";
  if (!kind) return null;
  const fieldId =
    kind === "field" && typeof value.fieldId === "string" ? value.fieldId : "";
  const jobDescription =
    kind === "jd" ? cleanText(value.jobDescription, 8000).trim() : "";
  if (kind === "field" && !fieldById(fieldId)) return null;
  if (kind === "jd" && !jobDescription) return null;
  return { kind, fieldId, jobDescription };
}

function cleanCritique(value) {
  if (!value || typeof value !== "object") return null;
  const summary = cleanText(value.summary, 4000).trim();
  if (!summary) return null;
  if (!Array.isArray(value.categories) || value.categories.length === 0)
    return null;
  const categories = [];
  for (const category of value.categories) {
    if (!category || typeof category !== "object") return null;
    const name = cleanText(category.name, 80).trim();
    const explanation = cleanText(category.explanation, 4000).trim();
    const score = Number(category.score);
    if (!name || !explanation || !Number.isFinite(score)) return null;
    const tips = Array.isArray(category.tips)
      ? category.tips
          .filter((tip) => typeof tip === "string" && tip.trim())
          .slice(0, 6)
      : [];
    categories.push({
      name,
      grade: cleanText(category.grade, 8).trim(),
      score,
      explanation,
      tips,
    });
    if (categories.length >= 8) break;
  }
  if (!categories.length) return null;
  return {
    summary,
    addressedQuestion: cleanText(value.addressedQuestion, 4000).trim(),
    categories,
  };
}

function cleanError(value) {
  if (!value || typeof value !== "object") return null;
  const message = cleanText(value.message, 2000).trim();
  if (!message) return null;
  return {
    kind: cleanText(value.kind, 40).trim() || "model",
    message,
    detail: cleanText(value.detail, 8000),
  };
}

function cleanMessages(value) {
  if (!Array.isArray(value)) return [];
  const messages = [];
  for (const item of value) {
    if (!item || (item.role !== "user" && item.role !== "model")) continue;
    const text = cleanText(item.text, 8000).trim();
    if (!text) continue;
    messages.push({
      id: cleanText(item.id, 80).trim() || `m-${messages.length}`,
      role: item.role,
      text,
    });
    if (messages.length >= 40) break;
  }
  return messages;
}

/**
 * Metadata for one unsaved practice take. The video bytes live in IndexedDB,
 * not in this record, and nothing here is a log or a local score row.
 */
export function normalizeAttemptRecord(value) {
  if (!value || typeof value !== "object") return null;
  if (value.version != null && value.version !== 1) return null;
  const interview = cleanInterview(value.interview);
  const recordingId = cleanText(value.recordingId, 80).trim();
  if (!interview || !recordingId) return null;
  const critique = cleanCritique(value.critique);
  let status = STATUSES.has(value.status) ? value.status : "loading";
  if (critique) status = "ready";
  else if (status === "ready") status = "loading";
  const error = status === "error" ? cleanError(value.error) : null;
  if (status === "error" && !error) status = "loading";
  return {
    version: 1,
    interview,
    recordingId,
    question: cleanText(value.question, 2000),
    notes: cleanText(value.notes, 8000),
    activeCategory: cleanText(value.activeCategory, 40).trim() || "all",
    videoName: cleanText(value.videoName, 160).trim() || `${recordingId}.webm`,
    videoType: cleanText(value.videoType, 80).trim() || "video/webm",
    status,
    phase: PHASES.has(value.phase) ? value.phase : "prepare",
    critique,
    error,
    messages: cleanMessages(value.messages),
    draft: cleanText(value.draft, 4000),
  };
}

export function readAttemptRecord(storage = defaultSession()) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ATTEMPT_STORAGE_KEY);
    if (!raw) return null;
    return normalizeAttemptRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeAttemptRecord(record, storage = defaultSession()) {
  const normalized = normalizeAttemptRecord(record);
  if (!normalized || !storage) return null;
  try {
    storage.setItem(ATTEMPT_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    return null;
  }
  return normalized;
}

export function clearAttemptRecord(storage = defaultSession()) {
  try {
    storage?.removeItem(ATTEMPT_STORAGE_KEY);
  } catch {
    // Private mode has nothing to remove.
  }
}

export function recordFromState(state) {
  if (!state?.recordingId || !state.interview) return null;
  return normalizeAttemptRecord({
    interview: state.interview,
    recordingId: state.recordingId,
    question: state.question,
    notes: state.notes,
    activeCategory: state.activeCategory,
    videoName: state.videoName,
    videoType: state.videoType,
    status: state.status,
    phase: state.phase,
    critique: state.critique,
    error: state.error,
    messages: state.messages,
    draft: state.draft,
  });
}

export function critiqueRunKey({
  recordingId = "",
  question = "",
  retry = 0,
  contextNote = "",
  coachNote = "",
} = {}) {
  return [
    recordingId,
    question,
    String(retry || 0),
    contextNote,
    coachNote,
  ].join("\n");
}

export function attemptMatchesContext(record, context) {
  const interview = record?.interview;
  if (!interview || !context) return false;
  if (interview.kind === "field" && context.kind === "field") {
    return interview.fieldId === (context.field?.id || "");
  }
  if (interview.kind === "jd" && context.kind === "jd") {
    return (
      interview.jobDescription.trim() ===
      String(context.jobDescription || "").trim()
    );
  }
  return false;
}

export function choiceMatchesAttempt(interview, choice) {
  if (!interview || !choice) return false;
  if (choice.kind === "field" && interview.kind === "field")
    return choice.fieldId === interview.fieldId;
  if (choice.kind === "jd" && interview.kind === "jd") {
    return (
      String(choice.jobDescription || "").trim() ===
      interview.jobDescription.trim()
    );
  }
  return false;
}

export function searchForAttempt(currentSearch, record) {
  const interview = record?.interview;
  if (!interview) return "";
  if (interview.kind === "field") {
    return practiceSearch(currentSearch, {
      kind: "field",
      fieldId: interview.fieldId,
    });
  }
  return practiceSearch(currentSearch, {
    kind: "jd",
    jobDescription: interview.jobDescription,
  });
}

export function questionReplacesAttempt(
  currentQuestion,
  nextQuestion,
  hasRecording,
) {
  if (!hasRecording) return false;
  return String(nextQuestion ?? "") !== String(currentQuestion ?? "");
}

function applyRecord(state, record) {
  return {
    ...state,
    hydrated: true,
    retain: true,
    leftAfterSave: false,
    savedTake: null,
    recordingId: record.recordingId,
    question: record.question,
    notes: record.notes,
    activeCategory: record.activeCategory,
    interview: record.interview,
    videoName: record.videoName,
    videoType: record.videoType,
    status: record.status,
    phase: record.phase,
    critique: record.critique,
    error: record.error,
    messages: record.messages,
    draft: record.draft,
    chatStatus: "idle",
    chatError: null,
    liveReply: "",
    retry: 0,
  };
}

export function attemptReducer(state, action) {
  switch (action.type) {
    case "hydrate":
      return action.record
        ? applyRecord(emptyAttemptState(), action.record)
        : { ...emptyAttemptState(), hydrated: true };
    case "hydrate-empty":
      return { ...emptyAttemptState(), hydrated: true };
    case "remember":
      return {
        ...emptyAttemptState(),
        hydrated: true,
        retain: true,
        recordingId: action.recordingId,
        question: action.question || "",
        notes: action.notes || "",
        interview: action.interview,
        videoName: action.videoName || "",
        videoType: action.videoType || "video/webm",
        status: "loading",
        phase: "prepare",
        activeCategory: "all",
      };
    case "clear-recording":
      return {
        ...emptyAttemptState(),
        hydrated: true,
        retain: true,
      };
    case "set-notes":
      if (!state.recordingId) return state;
      return { ...state, notes: action.notes };
    case "set-category":
      if (!state.recordingId) return state;
      return { ...state, activeCategory: action.activeCategory || "all" };
    case "set-draft":
      if (!state.recordingId) return state;
      return { ...state, draft: action.draft };
    case "critique-start":
      return {
        ...state,
        status: "loading",
        phase: "prepare",
        error: null,
        critique: null,
        messages: [],
        chatStatus: "idle",
        chatError: null,
        liveReply: "",
      };
    case "critique-phase":
      return {
        ...state,
        phase: PHASES.has(action.phase) ? action.phase : state.phase,
      };
    case "critique-ready":
      return {
        ...state,
        status: "ready",
        critique: action.critique,
        error: null,
        phase: "grade",
      };
    case "critique-error":
      return {
        ...state,
        status: "error",
        error: action.error,
        critique: null,
      };
    case "retry":
      return {
        ...state,
        retry: state.retry + 1,
        status: "loading",
        phase: "prepare",
        error: null,
        critique: null,
      };
    case "chat-begin":
      return {
        ...state,
        draft: "",
        chatStatus: "sending",
        chatError: null,
        messages: [
          ...state.messages,
          { id: action.id, role: "user", text: action.text },
        ],
      };
    case "chat-reply":
      return {
        ...state,
        chatStatus: "idle",
        liveReply: action.text,
        messages: [
          ...state.messages,
          { id: action.id, role: "model", text: action.text },
        ],
      };
    case "chat-fail":
      return { ...state, chatStatus: "idle", chatError: action.error };
    case "commit-save":
      return { ...state, retain: false, savedTake: action.saved };
    case "note-left":
      return { ...state, leftAfterSave: true };
    case "reset":
      return { ...emptyAttemptState(), hydrated: true };
    default:
      return state;
  }
}

function openAttemptDb(idb) {
  return new Promise((resolve, reject) => {
    if (!idb) {
      reject(new Error("indexedDB unavailable"));
      return;
    }
    const request = idb.open(ATTEMPT_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ATTEMPT_BLOB_STORE)) {
        db.createObjectStore(ATTEMPT_BLOB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error("indexedDB open failed"));
  });
}

function runStoreRequest(db, mode, makeRequest) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ATTEMPT_BLOB_STORE, mode);
    const request = makeRequest(tx.objectStore(ATTEMPT_BLOB_STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error("indexedDB request failed"));
  });
}

export function createMemoryBlobStore() {
  let blob = null;
  return {
    async read() {
      return blob;
    },
    async write(next) {
      blob = next;
    },
    async clear() {
      blob = null;
    },
  };
}

export function createIndexedDbBlobStore(idb = globalThis.indexedDB) {
  return {
    async read() {
      const db = await openAttemptDb(idb);
      try {
        return await runStoreRequest(db, "readonly", (store) =>
          store.get(ATTEMPT_BLOB_KEY),
        );
      } finally {
        db.close();
      }
    },
    async write(blob) {
      const db = await openAttemptDb(idb);
      try {
        await runStoreRequest(db, "readwrite", (store) =>
          store.put(blob, ATTEMPT_BLOB_KEY),
        );
      } finally {
        db.close();
      }
    },
    async clear() {
      const db = await openAttemptDb(idb);
      try {
        await runStoreRequest(db, "readwrite", (store) =>
          store.delete(ATTEMPT_BLOB_KEY),
        );
      } finally {
        db.close();
      }
    },
  };
}

let sharedBlobStore = null;

export function getAttemptBlobStore() {
  if (!sharedBlobStore) {
    try {
      sharedBlobStore = globalThis.indexedDB
        ? createIndexedDbBlobStore()
        : createMemoryBlobStore();
    } catch {
      sharedBlobStore = createMemoryBlobStore();
    }
  }
  return sharedBlobStore;
}

export async function forgetPersistedAttempt(
  storage = defaultSession(),
  blobs = getAttemptBlobStore(),
) {
  clearAttemptRecord(storage);
  try {
    await blobs?.clear();
  } catch {
    // The tab can still drop the in-memory copy.
  }
}
