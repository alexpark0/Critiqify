import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import PropTypes from "prop-types";
import { startCritiqueSession } from "../gemini/critiqueClient.js";
import { toCritiqueError } from "../gemini/critiqueFormat.js";
import { coachNoteFor, critiqueNoteFor } from "./interviewContext.js";
import {
  scorePatchForSavedTake,
  scoresFromCritique,
  upsertPracticeScore,
} from "./practiceStats.js";
import {
  attemptReducer,
  clearAttemptRecord,
  critiqueRunKey,
  emptyAttemptState,
  forgetPersistedAttempt,
  getAttemptBlobStore,
  readAttemptRecord,
  recordFromState,
  writeAttemptRecord,
} from "./practiceAttempt.js";
import { PracticeAttemptContext } from "./practiceAttemptContext.js";

function nextMessageId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function plainError(error) {
  return {
    kind: error?.kind || "model",
    message: error?.message || "The critique couldn't be restored.",
    detail: typeof error?.detail === "string" ? error.detail : "",
  };
}

function fileFromBlob(blob, record) {
  const type = blob.type || record.videoType || "video/webm";
  const name = record.videoName || `${record.recordingId}.webm`;
  if (typeof File === "function" && blob instanceof File) return blob;
  return new File([blob], name, { type });
}

const PracticeAttemptProvider = ({ children }) => {
  const [state, dispatch] = useReducer(
    attemptReducer,
    undefined,
    emptyAttemptState,
  );
  const [media, setMediaState] = useStateMedia();
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const stateRef = useRef(state);
  stateRef.current = state;
  const sessionRef = useRef(null);
  const abortRef = useRef(null);
  const generationRef = useRef(0);
  const readyKeyRef = useRef("");
  const persistGen = useRef(0);
  const blobIdRef = useRef("");
  const blobStoreRef = useRef(null);

  const blobStore = () => {
    if (!blobStoreRef.current) blobStoreRef.current = getAttemptBlobStore();
    return blobStoreRef.current;
  };

  const replaceMedia = useCallback(
    (next) => {
      const previous = mediaRef.current;
      if (previous.url && previous.url !== next.url)
        URL.revokeObjectURL(previous.url);
      mediaRef.current = next;
      setMediaState(next);
    },
    [setMediaState],
  );

  const dropMedia = useCallback(() => {
    replaceMedia({ file: null, url: "" });
  }, [replaceMedia]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const record = readAttemptRecord();
      if (!record) {
        if (!cancelled) dispatch({ type: "hydrate-empty" });
        return;
      }
      let blob = null;
      try {
        blob = await blobStore().read();
      } catch {
        blob = null;
      }
      if (cancelled) return;
      if (!blob || !blob.size) {
        clearAttemptRecord();
        dispatch({ type: "hydrate-empty" });
        return;
      }
      const file = fileFromBlob(blob, record);
      const url = URL.createObjectURL(file);
      if (cancelled) {
        URL.revokeObjectURL(url);
        return;
      }
      const key = critiqueRunKey({
        recordingId: record.recordingId,
        question: record.question,
        retry: 0,
        contextNote: critiqueNoteFor(record.interview),
        coachNote: coachNoteFor(record.interview),
      });
      readyKeyRef.current =
        record.status === "ready" || record.status === "error" ? key : "";
      blobIdRef.current = record.recordingId;
      replaceMedia({ file, url });
      dispatch({ type: "hydrate", record });
    };
    load().catch(() => {
      if (!cancelled) dispatch({ type: "hydrate-empty" });
    });
    return () => {
      cancelled = true;
    };
  }, [replaceMedia]);

  useEffect(() => {
    if (!state.hydrated || !state.retain || !state.recordingId) return;
    const record = recordFromState(state);
    if (record) writeAttemptRecord(record);
  }, [state]);

  useEffect(() => {
    if (!state.hydrated || !state.retain || !state.recordingId || !media.file)
      return undefined;
    if (blobIdRef.current === state.recordingId) return undefined;
    blobIdRef.current = state.recordingId;
    const gen = persistGen.current;
    const file = media.file;
    blobStore()
      .write(file)
      .then(() => {
        if (persistGen.current !== gen) return blobStore().clear();
        return null;
      })
      .catch(() => {
        blobIdRef.current = "";
      });
    return undefined;
  }, [state.hydrated, state.retain, state.recordingId, media.file]);

  const contextNote = critiqueNoteFor(state.interview);
  const coachNote = coachNoteFor(state.interview);

  useEffect(() => {
    if (!state.hydrated || !media.file || !state.recordingId) return undefined;
    const key = critiqueRunKey({
      recordingId: state.recordingId,
      question: state.question,
      retry: state.retry,
      contextNote,
      coachNote,
    });
    if (readyKeyRef.current === key) return undefined;

    const generation = generationRef.current + 1;
    generationRef.current = generation;
    const controller = new AbortController();
    abortRef.current = controller;
    sessionRef.current = null;
    dispatch({ type: "critique-start" });

    startCritiqueSession({
      videoFile: media.file,
      question: state.question,
      contextNote,
      coachNote,
      signal: controller.signal,
      onProgress: (phase) => {
        if (generationRef.current !== generation) return;
        dispatch({ type: "critique-phase", phase });
      },
    })
      .then((session) => {
        if (generationRef.current !== generation) return;
        sessionRef.current = session;
        readyKeyRef.current = key;
        dispatch({ type: "critique-ready", critique: session.critique });
      })
      .catch((caught) => {
        if (controller.signal.aborted || generationRef.current !== generation)
          return;
        const parsed = toCritiqueError(caught);
        if (parsed.kind === "aborted") return;
        readyKeyRef.current = key;
        dispatch({ type: "critique-error", error: plainError(parsed) });
      });

    return () => {
      generationRef.current += 1;
      controller.abort();
    };
  }, [
    state.hydrated,
    state.recordingId,
    state.question,
    state.retry,
    media.file,
    contextNote,
    coachNote,
  ]);

  useEffect(() => {
    const saved = state.savedTake;
    if (
      saved?.id &&
      saved.id === state.recordingId &&
      state.status === "ready" &&
      state.critique
    ) {
      const patch = scorePatchForSavedTake({
        takeId: state.recordingId,
        savedId: saved.id,
        url: saved.url || "",
        scores: scoresFromCritique(state.critique),
      });
      if (patch) upsertPracticeScore(patch);
    }
    if (!state.leftAfterSave || state.status === "loading") return;
    dropMedia();
    dispatch({ type: "reset" });
  }, [
    state.savedTake,
    state.recordingId,
    state.status,
    state.critique,
    state.leftAfterSave,
    dropMedia,
  ]);

  const rememberRecording = useCallback(
    (payload) => {
      const file = payload?.file;
      const recordingId =
        typeof payload?.recordingId === "string" ? payload.recordingId : "";
      if (!file || !recordingId || !payload.interview) return;
      persistGen.current += 1;
      readyKeyRef.current = "";
      blobIdRef.current = "";
      abortRef.current?.abort();
      generationRef.current += 1;
      sessionRef.current = null;
      const url = URL.createObjectURL(file);
      replaceMedia({ file, url });
      dispatch({
        type: "remember",
        recordingId,
        question: payload.question || "",
        notes: payload.notes || "",
        interview: payload.interview,
        videoName: file.name || `${recordingId}.webm`,
        videoType: file.type || "video/webm",
      });
    },
    [replaceMedia],
  );

  const clearRecording = useCallback(() => {
    const current = stateRef.current;
    if (!current.recordingId && !mediaRef.current.file) return;
    persistGen.current += 1;
    readyKeyRef.current = "";
    blobIdRef.current = "";
    abortRef.current?.abort();
    generationRef.current += 1;
    sessionRef.current = null;
    dropMedia();
    dispatch({ type: "clear-recording" });
    forgetPersistedAttempt(undefined, blobStore()).catch(() => {});
  }, [dropMedia]);

  const commitSave = useCallback(({ id, url }) => {
    if (!id) return;
    persistGen.current += 1;
    blobIdRef.current = "";
    dispatch({ type: "commit-save", saved: { id, url: url || "" } });
    forgetPersistedAttempt(undefined, blobStore()).catch(() => {});
  }, []);

  const onPracticeLeave = useCallback(() => {
    const current = stateRef.current;
    if (current.retain) return;
    if (current.status === "loading") {
      dispatch({ type: "note-left" });
      return;
    }
    readyKeyRef.current = "";
    sessionRef.current = null;
    dropMedia();
    dispatch({ type: "reset" });
  }, [dropMedia]);

  const setNotes = useCallback((notes) => {
    dispatch({
      type: "set-notes",
      notes: typeof notes === "string" ? notes : "",
    });
  }, []);

  const setActiveCategory = useCallback((activeCategory) => {
    dispatch({ type: "set-category", activeCategory });
  }, []);

  const setDraft = useCallback((draft) => {
    dispatch({
      type: "set-draft",
      draft: typeof draft === "string" ? draft : "",
    });
  }, []);

  const retryCritique = useCallback(() => {
    readyKeyRef.current = "";
    dispatch({ type: "retry" });
  }, []);

  const sendFollowUp = useCallback(async (text) => {
    const trimmed = String(text || "").trim();
    const current = stateRef.current;
    if (
      !trimmed ||
      current.chatStatus === "sending" ||
      current.status !== "ready"
    )
      return;
    const generation = generationRef.current;
    dispatch({ type: "chat-begin", id: nextMessageId(), text: trimmed });
    try {
      let session = sessionRef.current;
      if (!session) {
        const file = mediaRef.current.file;
        if (!file) throw new Error("missing recording");
        session = await startCritiqueSession({
          videoFile: file,
          question: current.question,
          contextNote: critiqueNoteFor(current.interview),
          coachNote: coachNoteFor(current.interview),
          onProgress: () => {},
        });
        if (generationRef.current !== generation) return;
        sessionRef.current = session;
      }
      const reply = await session.ask(trimmed);
      if (generationRef.current !== generation) return;
      dispatch({ type: "chat-reply", id: nextMessageId(), text: reply });
    } catch (caught) {
      if (generationRef.current !== generation) return;
      const parsed = toCritiqueError(caught);
      if (parsed.kind === "aborted") return;
      dispatch({ type: "chat-fail", error: plainError(parsed) });
    }
  }, []);

  const value = useMemo(
    () => ({
      hydrated: state.hydrated,
      recordingId: state.recordingId,
      question: state.question,
      notes: state.notes,
      activeCategory: state.activeCategory,
      interview: state.interview,
      videoFile: media.file,
      videoUrl: media.url,
      status: state.recordingId ? state.status : "empty",
      phase: state.phase,
      critique: state.critique,
      error: state.error,
      messages: state.messages,
      draft: state.draft,
      chatStatus: state.chatStatus,
      chatError: state.chatError,
      liveReply: state.liveReply,
      rememberRecording,
      clearRecording,
      commitSave,
      onPracticeLeave,
      setNotes,
      setActiveCategory,
      setDraft,
      retryCritique,
      sendFollowUp,
    }),
    [
      state,
      media.file,
      media.url,
      rememberRecording,
      clearRecording,
      commitSave,
      onPracticeLeave,
      setNotes,
      setActiveCategory,
      setDraft,
      retryCritique,
      sendFollowUp,
    ],
  );

  return (
    <PracticeAttemptContext.Provider value={value}>
      {children}
    </PracticeAttemptContext.Provider>
  );
};

function useStateMedia() {
  const [media, setMedia] = useReducer((_current, next) => next, {
    file: null,
    url: "",
  });
  return [media, setMedia];
}

export default PracticeAttemptProvider;

PracticeAttemptProvider.propTypes = {
  children: PropTypes.node,
};
