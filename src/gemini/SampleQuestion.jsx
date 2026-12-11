import { useRef, useState } from "react";
import PropTypes from "prop-types";
import { teleprompterView } from "../record/teleprompter.js";
import { createGeminiClient, geminiHttpOptions } from "./geminiClient.js";
import { toCritiqueError } from "./critiqueFormat.js";
import { GEMINI_MODEL, isMockGemini } from "./geminiEnv.js";
import {
  orderSamplePrompts,
  rememberShownId,
  readLastShownIds,
  sampleQuestionPrompt,
  themeIndexForPrompt,
} from "./sampleQuestions.js";
import GeminiAlert from "./GeminiAlert.jsx";

const SampleQuestion = ({
  onQuestion,
  question = "",
  elapsedSeconds = 0,
  playbackSeconds = 0,
  mode = "idle",
}) => {
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState(null);
  const orderRef = useRef(null);
  const cursorRef = useRef(-1);
  const prompt = teleprompterView({
    question,
    elapsedSeconds,
    playbackSeconds,
    mode,
  });

  function nextPrompt() {
    if (!orderRef.current) {
      // Drawn once per visit from Math.random. A later visit mounts again
      // and draws again; this ref is not stored or reused across loads.
      orderRef.current = orderSamplePrompts({ previousIds: readLastShownIds() });
    }
    const order = orderRef.current;
    const trimmed = typeof question === "string" ? question.trim() : "";
    let index = order.findIndex((item) => item.question === trimmed);
    if (index < 0) index = cursorRef.current;
    if (!Number.isInteger(index) || index < 0 || index >= order.length) index = -1;
    const nextIndex = (index + 1 + order.length) % order.length;
    return { nextIndex, prompt: order[nextIndex] };
  }

  async function aiRun() {
    setStatus("loading");
    setError(null);
    const { nextIndex, prompt: next } = nextPrompt();
    try {
      let text = "";
      if (isMockGemini()) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        text = next.question;
      } else {
        const ai = createGeminiClient();
        const response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: sampleQuestionPrompt(themeIndexForPrompt(next), question),
          config: { maxOutputTokens: 1024, httpOptions: await geminiHttpOptions() },
        });
        text = typeof response.text === "string" ? response.text.trim() : "";
        if (!text) {
          throw new Error("Gemini returned an empty question.");
        }
      }
      onQuestion?.(text);
      cursorRef.current = nextIndex;
      rememberShownId(next.id);
      setStatus("ready");
    } catch (caught) {
      const parsed = toCritiqueError(caught);
      if (parsed.kind === "aborted") {
        setStatus("idle");
        return;
      }
      setError(parsed);
      setStatus("error");
    }
  }

  return (
    <section className="teleprompter" aria-label="Teleprompter">
      <div className="teleprompter-bar">
        <p className="teleprompter-cue">{prompt.cue}</p>
        <span
          className={`timer-pill is-${prompt.timerMode}`}
          role="timer"
          aria-label={prompt.timerLabel}
        >
          {prompt.timerMode === "recording" ? (
            <span className="recording-dot" aria-hidden="true" />
          ) : null}
          {prompt.timerText}
        </span>
        <button type="button" onClick={aiRun} disabled={status === "loading"}>
          {status === "loading" ? "Generating…" : prompt.generateLabel}
        </button>
      </div>
      {status === "loading" ? (
        <p className="status" role="status">
          Asking for a practice question…
        </p>
      ) : null}
      {error ? <GeminiAlert kind={error.kind} message={error.message} /> : null}
      <p
        className={
          prompt.hasQuestion
            ? "teleprompter-question"
            : "teleprompter-question is-placeholder"
        }
      >
        {prompt.question}
      </p>
    </section>
  );
};

export default SampleQuestion;

SampleQuestion.propTypes = {
  onQuestion: PropTypes.func,
  question: PropTypes.string,
  elapsedSeconds: PropTypes.number,
  playbackSeconds: PropTypes.number,
  mode: PropTypes.string,
};
