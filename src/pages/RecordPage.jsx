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
  attemptMatchesContext,
  choiceMatchesAttempt,
  questionReplacesAttempt,
  searchForAttempt,
} from "../practice/practiceAttempt.js";
import { usePracticeAttempt } from "../practice/practiceAttemptContext.js";
import {
  contextChipLabel,
  practiceSearch,
  readStoredContext,
  resolvePracticeContext,
  sampleMemoryKey,
  storeJdResult,
  writeStoredContext,
} from "../practice/interviewContext.js";
import { extractTimelineMarkers } from "../playback/markers.js";
import ContextPicker from "./ContextPicker.jsx";
import "./ContextPicker.css";
import "./RecordPage.css";

function interviewFromContext(context) {
  return {
    kind: context.kind,
    fieldId: context.field?.id || "",
    jobDescription: context.kind === "jd" ? context.jobDescription : "",
  };
}

const PracticeSession = ({ context, demo, onChange }) => {
  const attempt = usePracticeAttempt();
  const memoryKey = sampleMemoryKey(
    context.kind === "jd" ? "jd" : context.field.id,
  );
  const audience =
    context.kind === "field" && context.field.id !== "behavioral"
      ? context.field.audience
      : "";
  const [jdPool, setJdPool] = useState(() =>
    context.kind === "jd" ? context.questions : null,
  );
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
  const poolKey = activePool
    ? activePool.map((item) => item.id).join("\n")
    : "";
  const drawnKey = useRef("");
  const restoredQuestion =
    !demo && attempt.recordingId && attemptMatchesContext(attempt, context)
      ? attempt.question
      : "";
  const restoredQuestionRef = useRef(restoredQuestion);
  const [question, setQuestion] = useState(
    demo ? DEMO_QUESTION : restoredQuestion || "",
  );
  const [localVideoFile, setLocalVideoFile] = useState(null);
  const [localCritique, setLocalCritique] = useState(null);
  const [localCategory, setLocalCategory] = useState("all");
  const playerRef = useRef(null);
  const leaveRef = useRef(attempt.onPracticeLeave);
  leaveRef.current = attempt.onPracticeLeave;
  const videoFile = demo ? localVideoFile : attempt.videoFile;
  const critique = demo ? localCritique : attempt.critique;
  const activeCategory = demo ? localCategory : attempt.activeCategory;
  const markers = useMemo(() => extractTimelineMarkers(critique), [critique]);
  const interview = useMemo(() => interviewFromContext(context), [context]);

  useEffect(() => {
    if (demo) return undefined;
    return () => leaveRef.current();
  }, [demo]);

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
    const restored = restoredQuestionRef.current;
    if (!demo && restored && !poolKey) {
      setQuestion(restored);
      return;
    }
    drawnKey.current = token;
    if (!demo && restored) {
      setQuestion(restored);
      restoredQuestionRef.current = "";
      return;
    }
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

  const handleRecordingReady = useCallback(
    (file, meta) => {
      if (demo) {
        setLocalVideoFile(file);
        setLocalCritique(null);
        setLocalCategory("all");
        return;
      }
      if (!file) {
        attempt.clearRecording();
        return;
      }
      attempt.rememberRecording({
        file,
        recordingId: meta?.id || "",
        question,
        notes: "",
        interview,
      });
    },
    [demo, attempt, question, interview],
  );

  const handleQuestion = useCallback(
    (next) => {
      if (
        questionReplacesAttempt(
          question,
          next,
          !demo && Boolean(attempt.recordingId),
        )
      ) {
        attempt.clearRecording();
      }
      setQuestion(next);
    },
    [question, demo, attempt],
  );

  const handleCritique = useCallback((next) => {
    setLocalCritique(next);
  }, []);

  const handleTakeSaved = useCallback(
    ({ id, url }) => {
      if (demo || !id) return;
      attempt.commitSave({ id, url });
    },
    [demo, attempt],
  );

  const handleDiscard = useCallback(() => {
    if (demo) {
      setLocalVideoFile(null);
      setLocalCritique(null);
      setLocalCategory("all");
      return;
    }
    attempt.clearRecording();
  }, [demo, attempt]);

  const jobDescription =
    context.kind === "jd" && jdStatus === "ready" ? context.jobDescription : "";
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

  const sessionView = demo
    ? null
    : {
        status: attempt.status,
        phase: attempt.phase,
        critique: attempt.critique,
        error: attempt.error,
        messages: attempt.messages,
        draft: attempt.draft,
        chatStatus: attempt.chatStatus,
        chatError: attempt.chatError,
        liveReply: attempt.liveReply,
        onRetry: attempt.retryCritique,
        onDraft: attempt.setDraft,
        onSend: attempt.sendFollowUp,
      };

  return (
    <div className="record-page">
      <h1 className="sr-only">Practice</h1>
      <div className="record-stage">
        <section
          className="panel recorder-panel"
          aria-labelledby="recorder-heading"
        >
          <VideoRecorder
            ref={playerRef}
            question={question}
            onQuestion={handleQuestion}
            markers={markers}
            activeCategory={activeCategory}
            demo={demo}
            onRecordingReady={handleRecordingReady}
            onTakeSaved={handleTakeSaved}
            onDiscard={handleDiscard}
            restoredTake={
              !demo && attempt.videoUrl
                ? {
                    url: attempt.videoUrl,
                    file: attempt.videoFile,
                    id: attempt.recordingId,
                  }
                : null
            }
            notes={demo ? undefined : attempt.notes}
            onNotes={demo ? undefined : attempt.setNotes}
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
          onCategoryFilter={demo ? setLocalCategory : attempt.setActiveCategory}
          onCritique={demo ? handleCritique : undefined}
          sessionView={sessionView}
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
  const attempt = usePracticeAttempt();
  const [stick, setStick] = useState(0);
  const [overridePicker, setOverridePicker] = useState(false);
  const active = useMemo(() => {
    // stick re-reads session storage when Continue keeps the same ?jd=1 URL.
    void stick;
    return resolvePracticeContext(location.search);
  }, [location.search, stick]);

  useEffect(() => {
    if (
      !attempt.hydrated ||
      overridePicker ||
      active ||
      !attempt.recordingId ||
      !attempt.interview
    ) {
      return;
    }
    if (attempt.interview.kind === "jd") {
      const stored = readStoredContext();
      const same =
        stored?.kind === "jd" &&
        stored.jobDescription.trim() ===
          attempt.interview.jobDescription.trim();
      if (!same) {
        writeStoredContext({
          kind: "jd",
          jobDescription: attempt.interview.jobDescription,
        });
        setStick((value) => value + 1);
      }
    }
    const search = searchForAttempt(location.search, attempt);
    if (search && search !== location.search) {
      navigate({ pathname: "/practice", search }, { replace: true });
    }
  }, [attempt, overridePicker, active, location.search, navigate]);

  useEffect(() => {
    if (!attempt.hydrated || !active || !attempt.recordingId) return;
    if (!attemptMatchesContext(attempt, active)) attempt.clearRecording();
  }, [attempt, active]);

  const showPractice = (choice) => {
    if (choice?.kind === "field" || choice?.kind === "jd")
      writeStoredContext(choice);
    navigate({
      pathname: "/practice",
      search: practiceSearch(location.search, choice),
    });
    setStick((value) => value + 1);
  };

  if (!attempt.hydrated) return null;

  if (!overridePicker && !active && attempt.recordingId) return null;

  if (overridePicker || !active) {
    return (
      <ContextPicker
        initial={readStoredContext()}
        onContinue={(choice) => {
          setOverridePicker(false);
          if (
            attempt.recordingId &&
            !choiceMatchesAttempt(attempt.interview, choice)
          ) {
            attempt.clearRecording();
          }
          showPractice(choice);
        }}
      />
    );
  }

  return (
    <PracticeSession
      key={
        active.kind === "field"
          ? `field:${active.field.id}`
          : `jd:${active.jobDescription}`
      }
      context={active}
      demo={isDemoMode(location.search)}
      onChange={() => {
        writeStoredContext(
          active.kind === "jd"
            ? { kind: "jd", jobDescription: active.jobDescription }
            : { kind: "field", fieldId: active.field.id },
        );
        setOverridePicker(true);
        showPractice(null);
      }}
    />
  );
};

export default RecordPage;
