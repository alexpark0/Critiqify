import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useLocation, useNavigate } from "react-router-dom";
import VideoRecorder from "../VideoRecorder";
import { DEMO_QUESTION, isDemoMode } from "../demo/demoMode.js";
import VideoCritique from "../gemini/VideoCritique";
import {
  SAMPLE_PROMPTS,
  orderSamplePrompts,
  readLastShownIds,
  rememberShownId,
} from "../gemini/sampleQuestions.js";
import { generateJobQuestions } from "../practice/generateJobQuestions.js";
import {
  contextChipLabel,
  practiceSearch,
  readStoredContext,
  resolvePracticeContext,
  sampleMemoryKey,
  storeJdResult,
  writeStoredContext,
} from "../practice/interviewContext.js";
import {
  scorePatchForSavedTake,
  scoresFromCritique,
  upsertPracticeScore,
} from "../practice/practiceStats.js";
import { extractTimelineMarkers } from "../playback/markers.js";
import ContextPicker from "./ContextPicker.jsx";
import "./ContextPicker.css";
import "./RecordPage.css";

const PracticeSession = ({ context, demo, onChange }) => {
  const memoryKey = sampleMemoryKey(context.kind === "jd" ? "jd" : context.field.id);
  const audience =
    context.kind === "field" && context.field.id !== "behavioral" ? context.field.audience : "";
  const [jdPool, setJdPool] = useState(() => (context.kind === "jd" ? context.questions : null));
  const [jdStatus, setJdStatus] = useState(() => {
    if (context.kind !== "jd") return "ready";
    if (context.questions?.length) return "ready";
    if (context.fallback) return "fallback";
    return "loading";
  });
  const activePool =
    context.kind === "field"
      ? context.field.prompts
      : jdPool?.length
        ? jdPool
        : jdStatus === "fallback"
          ? SAMPLE_PROMPTS
          : null;
  const poolKey = activePool ? activePool.map((item) => item.id).join("\n") : "";
  const drawnKey = useRef("");
  const [question, setQuestion] = useState(demo ? DEMO_QUESTION : "");
  const [videoFile, setVideoFile] = useState(null);
  const [recordingId, setRecordingId] = useState("");
  const [critique, setCritique] = useState(null);
  const [activeCategory, setActiveCategory] = useState("all");
  const playerRef = useRef(null);
  const savedTakeRef = useRef(null);
  const scoresByTakeRef = useRef(new Map());
  const markers = useMemo(() => extractTimelineMarkers(critique), [critique]);
  const interview = useMemo(
    () => ({
      kind: context.kind,
      fieldId: context.field?.id || "",
      jobDescription: context.kind === "jd" ? context.jobDescription : "",
    }),
    [context.kind, context.field, context.jobDescription],
  );

  useEffect(() => {
    if (context.kind !== "jd" || jdStatus !== "loading") return undefined;
    const controller = new AbortController();
    let cancelled = false;
    generateJobQuestions(context.jobDescription, { signal: controller.signal })
      .then((questions) => {
        if (cancelled) return;
        if (questions?.length) {
          setJdPool(questions);
          setJdStatus("ready");
          storeJdResult(context.jobDescription, questions, false);
        } else {
          setJdPool(null);
          setJdStatus("fallback");
          storeJdResult(context.jobDescription, [], true);
        }
      })
      .catch((error) => {
        if (cancelled || error?.name === "AbortError") return;
        setJdPool(null);
        setJdStatus("fallback");
        storeJdResult(context.jobDescription, [], true);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [context.kind, context.jobDescription, jdStatus]);

  useEffect(() => {
    const token = `${demo ? "demo" : "live"}|${memoryKey}|${poolKey}`;
    if (drawnKey.current === token) return;
    drawnKey.current = token;
    if (demo) {
      setQuestion(DEMO_QUESTION);
      return;
    }
    if (!activePool?.length) {
      setQuestion("");
      return;
    }
    const order = orderSamplePrompts({
      previousIds: readLastShownIds(undefined, memoryKey),
      prompts: activePool,
    });
    setQuestion(order[0]?.question || "");
    if (order[0]?.id) rememberShownId(order[0].id, undefined, memoryKey);
  }, [activePool, demo, memoryKey, poolKey]);

  const handleRecordingReady = useCallback((file, meta) => {
    setVideoFile(file);
    setRecordingId(meta?.id || "");
    setCritique(null);
    setActiveCategory("all");
    savedTakeRef.current = null;
  }, []);

  // A critique stays in memory until Save. If it finishes after that click,
  // attach it to the take that was just stored and to no other recording.
  const handleCritique = useCallback((next) => {
    setCritique(next);
    if (demo || !next || !recordingId) return;
    const scores = scoresFromCritique(next);
    scoresByTakeRef.current.set(recordingId, scores);
    const saved = savedTakeRef.current;
    const patch = scorePatchForSavedTake({
      takeId: recordingId,
      savedId: saved?.id || "",
      url: saved?.url || "",
      scores,
    });
    if (patch) upsertPracticeScore(patch);
  }, [demo, recordingId]);

  const handleTakeSaved = useCallback(({ id, url }) => {
    if (demo || !id) return;
    if (recordingId === id) savedTakeRef.current = { id, url };
    const patch = scorePatchForSavedTake({
      takeId: id,
      savedId: id,
      url,
      scores: scoresByTakeRef.current.get(id),
    });
    if (patch) upsertPracticeScore(patch);
  }, [demo, recordingId]);

  const jobDescription = context.kind === "jd" && jdStatus === "ready" ? context.jobDescription : "";
  const questionNote =
    jdStatus === "loading"
      ? "Writing questions from this job description…"
      : jdStatus === "fallback"
        ? "Using general behavioral questions. Tailoring from the job description didn't succeed."
        : "";

  const contextBar = (
    <div className="practice-context">
      <p className="practice-chip">
        <span>{contextChipLabel(context)}</span>
        <button type="button" className="chip-change" onClick={onChange}>
          Change
        </button>
      </p>
    </div>
  );

  return (
    <div className="record-page">
      <h1 className="sr-only">Practice</h1>
      <div className="record-stage">
        <section className="panel recorder-panel" aria-labelledby="recorder-heading">
          <VideoRecorder
            ref={playerRef}
            question={question}
            onQuestion={setQuestion}
            markers={markers}
            activeCategory={activeCategory}
            demo={demo}
            onRecordingReady={handleRecordingReady}
            onTakeSaved={handleTakeSaved}
            prompts={activePool}
            memoryKey={memoryKey}
            audience={audience}
            jobDescription={jobDescription}
            questionLocked={jdStatus === "loading"}
            questionNote={questionNote}
            leading={contextBar}
          />
        </section>
        <VideoCritique
          videoFile={videoFile}
          question={question}
          interview={interview}
          activeCategory={activeCategory}
          onCategoryFilter={setActiveCategory}
          onCritique={handleCritique}
          onSeek={(seconds) => playerRef.current?.seekTo(seconds)}
        />
      </div>
    </div>
  );
};

PracticeSession.propTypes = {
  context: PropTypes.shape({
    kind: PropTypes.string.isRequired,
    field: PropTypes.shape({
      id: PropTypes.string,
      audience: PropTypes.string,
      prompts: PropTypes.array,
    }),
    jobDescription: PropTypes.string,
    questions: PropTypes.arrayOf(
      PropTypes.shape({
        id: PropTypes.string,
        question: PropTypes.string,
      }),
    ),
    fallback: PropTypes.bool,
  }).isRequired,
  demo: PropTypes.bool,
  onChange: PropTypes.func,
};

const RecordPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [stick, setStick] = useState(0);
  const active = useMemo(() => {
    // stick re-reads session storage when Continue keeps the same ?jd=1 URL.
    void stick;
    return resolvePracticeContext(location.search);
  }, [location.search, stick]);

  const showPractice = (choice) => {
    if (choice?.kind === "field" || choice?.kind === "jd") writeStoredContext(choice);
    navigate({
      pathname: "/practice",
      search: practiceSearch(location.search, choice),
    });
    setStick((value) => value + 1);
  };

  if (!active) {
    return <ContextPicker initial={readStoredContext()} onContinue={showPractice} />;
  }

  return (
    <PracticeSession
      key={active.kind === "field" ? `field:${active.field.id}` : `jd:${active.jobDescription}`}
      context={active}
      demo={isDemoMode(location.search)}
      onChange={() => {
        writeStoredContext(
          active.kind === "jd"
            ? { kind: "jd", jobDescription: active.jobDescription }
            : { kind: "field", fieldId: active.field.id },
        );
        showPractice(null);
      }}
    />
  );
};

export default RecordPage;
