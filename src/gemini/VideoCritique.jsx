import { useEffect, useId, useRef, useState } from "react";
import PropTypes from "prop-types";
import TimestampText from "../playback/TimestampText.jsx";
import {
  CATEGORY_FILTERS,
  categoryLabel,
  scoreMeterModel,
  toggleCategoryFilter,
} from "../playback/markers.js";
import { feedbackPanels } from "../record/feedbackTabs.js";
import { coachNoteFor, critiqueNoteFor, suggestionsFor } from "../practice/interviewContext.js";
import { startCritiqueSession } from "./critiqueClient.js";
import { toCritiqueError } from "./critiqueFormat.js";
import GeminiAlert from "./GeminiAlert.jsx";
import "./VideoCritique.css";

const PHASE_COPY = {
  prepare: "Preparing your recording…",
  upload: "Uploading this recording to Gemini…",
  process: "Processing your video…",
  grade: "Grading cadence, eye contact, filler words, and intonation…",
  retry: "Gemini's first answer couldn't be read. Trying again…",
  "retry-http": "Gemini returned an error. Trying again…",
};

const SCORECARD_CATEGORIES = CATEGORY_FILTERS.filter((filter) => filter.id !== "all");

const PLACEHOLDER = {
  summary: "A short read of the whole answer will land here.",
  answered: "Whether the answer covered the question will land here.",
  note: "Notes for this category will show here.",
  tip: "A suggestion will show here.",
  markers: "Timeline markers show up after you record.",
};

function nextMessageId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const VideoCritique = ({
  videoFile,
  question,
  onSeek,
  activeCategory = "all",
  onCategoryFilter,
  onCritique,
  interview = null,
}) => {
  const chatFieldId = useId();
  const sessionRef = useRef(null);
  const generationRef = useRef(0);
  const onCritiqueRef = useRef(onCritique);
  onCritiqueRef.current = onCritique;
  const chatScrollRef = useRef(null);
  const draftRef = useRef(null);
  const [retryCount, setRetryCount] = useState(0);
  const [status, setStatus] = useState(videoFile ? "loading" : "empty");
  const [phase, setPhase] = useState("prepare");
  const [critique, setCritique] = useState(null);
  const [error, setError] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [chatStatus, setChatStatus] = useState("idle");
  const [chatError, setChatError] = useState(null);
  const [liveReply, setLiveReply] = useState("");
  const panels = feedbackPanels(messages.length);
  const suggestions = suggestionsFor(interview);
  const contextNote = critiqueNoteFor(interview);
  const coachNote = coachNoteFor(interview);

  useEffect(() => {
    if (!videoFile) {
      generationRef.current += 1;
      sessionRef.current = null;
      setStatus("empty");
      setCritique(null);
      setError(null);
      setMessages([]);
      setChatError(null);
      setChatStatus("idle");
      setLiveReply("");
      return undefined;
    }

    const generation = generationRef.current + 1;
    generationRef.current = generation;
    const controller = new AbortController();
    sessionRef.current = null;
    setStatus("loading");
    setPhase("prepare");
    setCritique(null);
    setError(null);
    setMessages([]);
    setChatError(null);
    setChatStatus("idle");
    setLiveReply("");

    startCritiqueSession({
      videoFile,
      question,
      contextNote,
      coachNote,
      signal: controller.signal,
      onProgress: (nextPhase) => {
        if (generationRef.current !== generation) return;
        setPhase(nextPhase);
      },
    })
      .then((session) => {
        if (generationRef.current !== generation) return;
        sessionRef.current = session;
        setCritique(session.critique);
        setStatus("ready");
      })
      .catch((caught) => {
        if (controller.signal.aborted || generationRef.current !== generation) return;
        const parsed = toCritiqueError(caught);
        if (parsed.kind === "aborted") return;
        setError(parsed);
        setStatus("error");
      });

    return () => {
      generationRef.current += 1;
      controller.abort();
    };
  }, [videoFile, question, retryCount, contextNote, coachNote]);

  useEffect(() => {
    // Notify once when this critique becomes ready. A new recording changes
    // the parent callback, and that must not store the previous critique.
    if (status === "ready" && critique) onCritiqueRef.current?.(critique);
  }, [status, critique]);

  useEffect(() => {
    const log = chatScrollRef.current;
    if (!log) return;
    log.scrollTop = log.scrollHeight;
  }, [messages, chatStatus]);

  const chatLocked = status !== "ready";

  const selectCategory = (id) => {
    onCategoryFilter?.(toggleCategoryFilter(activeCategory, id));
  };

  const sendFollowUp = async (event) => {
    event.preventDefault();
    const text = draft.trim();
    const session = sessionRef.current;
    if (!text || chatLocked || chatStatus === "sending" || !session) return;

    const generation = generationRef.current;
    setDraft("");
    setChatError(null);
    setChatStatus("sending");
    setMessages((current) => [
      ...current,
      { id: nextMessageId(), role: "user", text },
    ]);

    try {
      const reply = await session.ask(text);
      if (generationRef.current !== generation) return;
      setMessages((current) => [
        ...current,
        { id: nextMessageId(), role: "model", text: reply },
      ]);
      setLiveReply(reply);
      setChatStatus("idle");
    } catch (caught) {
      if (generationRef.current !== generation) return;
      const parsed = toCritiqueError(caught);
      if (parsed.kind === "aborted") return;
      setChatError(parsed);
      setChatStatus("idle");
    }
  };

  const applySuggestion = (prompt) => {
    setDraft(prompt);
    draftRef.current?.focus();
  };

  const populated = status === "ready" && Boolean(critique);
  const categories = populated
    ? critique.categories
    : SCORECARD_CATEGORIES.map((filter) => ({ name: filter.id, placeholder: true }));
  const filterLabel = populated
    ? activeCategory === "all"
      ? "All timeline markers"
      : `${categoryLabel(activeCategory)} markers on the scrubber`
    : PLACEHOLDER.markers;
  const showSuggestions = messages.length === 0;

  return (
    <>
      <section
        className="panel feedback-column critique-column"
        aria-labelledby="critique-heading"
        aria-busy={status === "loading"}
      >
        <div className="feedback-head">
          <h2 id="critique-heading">{panels.critique.label}</h2>
        </div>
        <div className="feedback-scroll">
          {status === "loading" ? (
            <p className="status" role="status">
              {PHASE_COPY[phase] ?? PHASE_COPY.prepare}
            </p>
          ) : null}

          {status === "error" && error ? (
            <GeminiAlert
              kind={error.kind}
              message={error.message}
              detail={error.detail}
              onRetry={() => setRetryCount((count) => count + 1)}
            />
          ) : null}

          <div className={populated ? "critique-body" : "critique-body is-placeholder"}>
            <div className="summary-block">
              <h3>Overall</h3>
              <p className={populated ? undefined : "placeholder-copy"}>
                {populated ? (
                  <TimestampText text={critique.summary} onSeek={onSeek} />
                ) : (
                  PLACEHOLDER.summary
                )}
              </p>
            </div>
            {populated && !critique.addressedQuestion ? null : (
              <div className="summary-block">
                <h3>Did you answer it?</h3>
                <p className={populated ? undefined : "placeholder-copy"}>
                  {populated ? (
                    <TimestampText text={critique.addressedQuestion} onSeek={onSeek} />
                  ) : (
                    PLACEHOLDER.answered
                  )}
                </p>
              </div>
            )}
            <div className="filter-pills" role="group" aria-label="Filter timeline by category">
              {CATEGORY_FILTERS.map((filter) => (
                <button
                  key={filter.id}
                  type="button"
                  aria-pressed={activeCategory === filter.id}
                  onClick={() => selectCategory(filter.id)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
            <p className="filter-status">{filterLabel}</p>
            <div className="category-list">
              {categories.map((category) => {
                const placeholder = Boolean(category.placeholder);
                const meter = placeholder ? null : scoreMeterModel(category.score);
                const active = activeCategory === category.name;
                const label = categoryLabel(category.name);
                return (
                  <article
                    className={active ? "category-card is-active" : "category-card"}
                    key={category.name}
                  >
                    <div className="category-head">
                      <button
                        type="button"
                        className="category-name"
                        aria-pressed={active}
                        onClick={() => selectCategory(category.name)}
                      >
                        {label}
                      </button>
                      {placeholder ? (
                        <div
                          className="score-meter is-empty"
                          role="meter"
                          aria-valuemin={0}
                          aria-valuemax={10}
                          aria-valuetext="No score yet"
                          aria-label={`${label} score`}
                        >
                          <span className="score-meter-fill" />
                        </div>
                      ) : (
                        <div
                          className={`score-meter is-${meter.tone}`}
                          role="meter"
                          aria-valuemin={0}
                          aria-valuemax={10}
                          aria-valuenow={meter.value}
                          aria-valuetext={`${meter.value} out of 10`}
                          aria-label={`${label} score`}
                        >
                          <span className="score-meter-fill" style={{ width: meter.width }} />
                        </div>
                      )}
                      <p className="category-score">
                        {placeholder ? (
                          <>
                            <span className="grade-badge is-empty">–</span>
                            <span className="score-value is-empty">–/10</span>
                          </>
                        ) : (
                          <>
                            <span className={`grade-badge is-${meter.tone}`}>{category.grade}</span>
                            <span className={`score-value is-${meter.tone}`}>{category.score}/10</span>
                          </>
                        )}
                      </p>
                    </div>
                    <p className={placeholder ? "placeholder-copy" : undefined}>
                      {placeholder ? (
                        PLACEHOLDER.note
                      ) : (
                        <TimestampText text={category.explanation} onSeek={onSeek} />
                      )}
                    </p>
                    <p className="tips-label">Try this</p>
                    <ul className="tips">
                      {placeholder ? (
                        <li className="placeholder-copy">{PLACEHOLDER.tip}</li>
                      ) : (
                        category.tips.map((tip, index) => (
                          <li key={`${category.name}-${index}`}>
                            <TimestampText text={tip} onSeek={onSeek} />
                          </li>
                        ))
                      )}
                    </ul>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section className="panel feedback-column chat-column" aria-labelledby="chat-heading">
        <div className="feedback-head">
          <h2 id="chat-heading">{panels.chat.label}</h2>
          {panels.chat.badge ? (
            <span className="count-badge" aria-label={`${panels.chat.badge} messages`}>
              {panels.chat.badge}
            </span>
          ) : null}
        </div>
        <div className="feedback-scroll" ref={chatScrollRef}>
          <div className="coach-stack">
            <h3>Ask about this recording</h3>
            {chatLocked ? (
              <p className="status">Chat unlocks after your critique is ready.</p>
            ) : messages.length === 0 ? (
              <p className="status">
                Ask a follow-up about this recording. The conversation already
                includes the video and the critique.
              </p>
            ) : null}
            {showSuggestions ? (
              <div className="chat-suggestions" role="group" aria-label="Suggested prompts">
                {suggestions.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={chatStatus === "sending"}
                    onClick={() => applySuggestion(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            ) : null}
            {messages.length > 0 || chatStatus === "sending" ? (
              <ul className="chat-log" aria-label="Follow-up chat">
                {messages.map((message) => (
                  <li
                    key={message.id}
                    className={
                      message.role === "user"
                        ? "chat-bubble is-user"
                        : "chat-bubble is-model"
                    }
                  >
                    <span className="chat-role">
                      {message.role === "user" ? "You" : "Gemini"}
                    </span>
                    <p>
                      <TimestampText text={message.text} onSeek={onSeek} />
                    </p>
                  </li>
                ))}
                {chatStatus === "sending" ? (
                  <li className="chat-bubble is-model" aria-busy="true">
                    <span className="chat-role">Gemini</span>
                    <p>Thinking…</p>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
        </div>
        <p className="sr-only" aria-live="polite">
          {liveReply}
        </p>
        {chatError ? (
          <GeminiAlert
            kind={chatError.kind}
            message={chatError.message}
            detail={chatError.detail}
          />
        ) : null}
        <form className="chat-composer" onSubmit={sendFollowUp}>
          <div className="inline-field">
            <div className="grow">
              <label htmlFor={chatFieldId}>Follow-up question</label>
              <textarea
                id={chatFieldId}
                ref={draftRef}
                rows={2}
                value={draft}
                disabled={chatLocked || chatStatus === "sending"}
                placeholder={
                  chatLocked
                    ? "Available after the critique"
                    : "Ask about a grade, a timestamp, or what to try next"
                }
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
            </div>
            <button
              type="submit"
              disabled={chatLocked || chatStatus === "sending" || !draft.trim()}
            >
              {chatStatus === "sending" ? "Sending…" : "Send"}
            </button>
          </div>
        </form>
      </section>
    </>
  );
};

export default VideoCritique;

VideoCritique.propTypes = {
  videoFile: PropTypes.object,
  question: PropTypes.string,
  onSeek: PropTypes.func,
  activeCategory: PropTypes.string,
  onCategoryFilter: PropTypes.func,
  onCritique: PropTypes.func,
  interview: PropTypes.shape({
    kind: PropTypes.string,
    fieldId: PropTypes.string,
    jobDescription: PropTypes.string,
  }),
};
