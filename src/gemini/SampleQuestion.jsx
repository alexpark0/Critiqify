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
} from "./sampleQuestions.js";

const SampleQuestion = ({
  onQuestion,
  question = "",
  elapsedSeconds = 0,
  playbackSeconds = 0,
  mode = "idle",
  prompts = null,
  memoryKey = "",
  audience = "",
  jobDescription = "",
  locked = false,
  note = "",
}) => {
  const [status, setStatus] = useState("idle");
  const orderRef = useRef(null);
  const cursorRef = useRef(-1);
  const orderKeyRef = useRef("");
  const prompt = teleprompterView({
    question,
    elapsedSeconds,
    playbackSeconds,
    mode,
  });
  const poolKey = Array.isArray(prompts) ? prompts.map((item) => item.id).join("|") : "";

  function nextPrompt() {
    if (orderKeyRef.current !== poolKey) {
      orderRef.current = null;
      cursorRef.current = -1;
      orderKeyRef.current = poolKey;
    }
    if (!orderRef.current) {
      // Drawn once per visit from Math.random. A later visit mounts again
      // and draws again; this ref is not stored or reused across loads.
      orderRef.current = orderSamplePrompts({
        previousIds: readLastShownIds(undefined, memoryKey || undefined),
        prompts: prompts?.length ? prompts : undefined,
      });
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
    if (locked) return;
    setStatus("loading");
    const { nextIndex, prompt: next } = nextPrompt();
    const themeIndex = orderRef.current.findIndex((item) => item.id === next.id);
    try {
      let text = "";
      if (isMockGemini()) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        text = next.question;
      } else {
        const ai = createGeminiClient();
        const response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: sampleQuestionPrompt(themeIndex >= 0 ? themeIndex : 0, question, {
            prompts: orderRef.current,
            audience,
            jobDescription,
          }),
          config: { maxOutputTokens: 1024, httpOptions: await geminiHttpOptions() },
        });
        text = typeof response.text === "string" ? response.text.trim() : "";
        if (!text) text = next.question;
      }
      onQuestion?.(text);
      cursorRef.current = nextIndex;
      rememberShownId(next.id, undefined, memoryKey || undefined);
      setStatus("ready");
    } catch (caught) {
      const parsed = toCritiqueError(caught);
      if (parsed.kind === "aborted") {
        setStatus("idle");
        return;
      }
      // The field pool, or the questions already written from a job
      // description, still give the candidate something tailored to say.
      onQuestion?.(next.question);
      cursorRef.current = nextIndex;
      rememberShownId(next.id, undefined, memoryKey || undefined);
      setStatus("ready");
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
        <button type="button" onClick={aiRun} disabled={locked || status === "loading"}>
          {status === "loading" ? "Generating…" : prompt.generateLabel}
        </button>
      </div>
      {note ? (
        <p className="status" role="status">
          {note}
        </p>
      ) : null}
      {status === "loading" ? (
        <p className="status" role="status">
          Asking for a practice question…
        </p>
      ) : null}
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
  prompts: PropTypes.array,
  memoryKey: PropTypes.string,
  audience: PropTypes.string,
  jobDescription: PropTypes.string,
  locked: PropTypes.bool,
  note: PropTypes.string,
};
