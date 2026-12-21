import "./LandingPage.css";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { IoIosArrowDown } from "react-icons/io";
import { FiBarChart2, FiFileText, FiMessageCircle, FiVideo } from "react-icons/fi";

const steps = [
  {
    title: "Get a sample question",
    body: "Choose a field or paste a job description, then get a question that fits.",
    icon: FiFileText,
  },
  {
    title: "Record your answer",
    body: "Turn on the camera and microphone, then capture your response.",
    icon: FiVideo,
  },
  {
    title: "Get your graded critique",
    body: "See cadence, eye contact, filler words, and intonation, with notes on specific moments.",
    icon: FiBarChart2,
  },
  {
    title: "Chat with the AI",
    body: "Ask follow-ups about this recording and dig deeper into the feedback.",
    icon: FiMessageCircle,
  },
];

const scores = [
  { name: "Cadence", grade: "B", score: 7, tone: "strong" },
  { name: "Eye contact", grade: "C", score: 6, tone: "flag" },
  { name: "Filler words", grade: "C", score: 5, tone: "flag" },
  { name: "Intonation", grade: "B", score: 8, tone: "strong" },
];

const moments = [
  { time: "0:11", label: "Cadence", detail: "The pace picks up while the fix is described." },
  { time: "0:22", label: "Eye contact", detail: "Eyes drop from the camera through the example." },
  { time: "0:24", label: "Filler words", detail: "A stretch of “uh” while the result is found." },
  { time: "0:34", label: "Cadence", detail: "The close slows down and is easier to follow." },
];

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function scrollBehavior() {
  return prefersReducedMotion() ? "auto" : "smooth";
}

const LandingPage = () => {
  const { hash } = useLocation();
  const navigate = useNavigate();
  const landingRef = useRef(null);
  const [motionReady] = useState(
    () =>
      typeof window !== "undefined" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  useEffect(() => {
    if (hash === "#privacy") {
      navigate("/privacy", { replace: true });
      return;
    }
    if (!hash) return;
    const target = document.getElementById(hash.slice(1));
    target?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }, [hash, navigate]);

  useEffect(() => {
    const root = landingRef.current;
    if (!root) return undefined;

    const reveals = [...root.querySelectorAll("[data-reveal]")];
    const meters = [...root.querySelectorAll("[data-meters]")];

    if (!motionReady) {
      reveals.forEach((node) => node.classList.add("is-visible"));
      meters.forEach((node) => node.classList.add("meters-ready"));
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-visible");
          if (entry.target.hasAttribute("data-meters")) {
            entry.target.classList.add("meters-ready");
          }
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.18, rootMargin: "0px 0px -6% 0px" },
    );

    reveals.forEach((node) => observer.observe(node));
    meters.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [motionReady]);

  const scrollToHowTo = () => {
    document
      .getElementById("how-to")
      ?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  };

  return (
    <div
      className={motionReady ? "landing motion-ready" : "landing"}
      ref={landingRef}
    >
      <section
        className="hero"
        id="overview"
        aria-labelledby="hero-title"
      >
        <div className="hero-bg" aria-hidden="true" />
        <div className="hero-overlay" aria-hidden="true" />
        <div className="hero-layout fade-in">
          <div className="hero-copy">
            <h1 id="hero-title">
              AI-Powered
              <br />
              Interview Prep
            </h1>
            <p className="lede">
              Record a practice answer and get a graded critique of your
              cadence, eye contact, filler words, and intonation, with notes
              on the moments that matter.
            </p>
            <Link to="/practice" className="button">
              Start practicing
            </Link>
          </div>
          <aside
            className="score-preview"
            aria-label="Sample critique"
            data-meters=""
          >
            <p className="score-preview-kicker">Sample critique</p>
            <ul className="score-rows">
              {scores.map((item, index) => (
                <li className="score-row" key={item.name}>
                  <span className="score-name">{item.name}</span>
                  <span
                    className={`score-meter is-${item.tone}`}
                    role="img"
                    aria-label={`${item.name} ${item.score} out of 10`}
                  >
                    <span
                      style={{
                        "--meter": item.score / 10,
                        "--meter-index": index,
                      }}
                    />
                  </span>
                  <span className={`score-grade is-${item.tone}`}>
                    {item.grade}
                  </span>
                  <span className={`score-value is-${item.tone}`}>
                    {item.score}/10
                  </span>
                </li>
              ))}
            </ul>
            <div className="score-tip">
              <p className="score-tip-label">Try this · Cadence</p>
              <p>
                <span className="score-time">0:11</span> Pause after you name
                the problem, then give the one-sentence answer before the
                details.
              </p>
            </div>
          </aside>
        </div>
        <button type="button" className="scroll-cue" onClick={scrollToHowTo}>
          <IoIosArrowDown aria-hidden="true" />
          <span className="sr-only">Scroll to how to use</span>
        </button>
      </section>

      <section className="how-to" id="how-to" aria-labelledby="how-to-title">
        <div className="how-to-bg" aria-hidden="true" />
        <div className="how-to-overlay" aria-hidden="true" />
        <div className="how-to-inner">
          <div className="reveal" data-reveal="">
            <h2 id="how-to-title">How to use</h2>
            <p className="how-to-lede">
              Four steps from a practice question to a conversation about your
              answer.
            </p>
          </div>
          <ol className="how-steps">
            {steps.map((step, index) => {
              const Icon = step.icon;
              return (
                <li
                  key={step.title}
                  className="reveal"
                  data-reveal=""
                  style={{ "--reveal-delay": `${index * 70}ms` }}
                >
                  <span className="how-step-icon" aria-hidden="true">
                    <Icon />
                  </span>
                  <div className="how-step-copy">
                    <p className="how-step-kicker">Step {index + 1}</p>
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </div>
                </li>
              );
            })}
          </ol>
          <Link
            to="/practice"
            className="button how-to-action reveal"
            data-reveal=""
          >
            Start practicing
          </Link>
        </div>
      </section>

      <section
        className="deep-dive"
        id="feedback"
        aria-labelledby="feedback-title"
      >
        <div className="deep-dive-inner">
          <div className="reveal" data-reveal="">
            <h2 id="feedback-title">Critique and Coach Chat</h2>
            <p className="deep-dive-lede">
              After a take, the critique grades the delivery and points at the
              moments behind each score. Coach Chat then answers follow-ups
              about that same recording.
            </p>
          </div>
          <div className="deep-dive-grid">
            <article
              className="deep-card reveal"
              data-reveal=""
              data-meters=""
            >
              <h3>Critique</h3>
              <p>
                Each take is scored for cadence, eye contact, filler words, and
                intonation. Notes and tips point at the timestamps where those
                moments show up.
              </p>
              <div className="critique-preview">
                <p className="preview-kicker">Sample breakdown</p>
                <p className="preview-summary">
                  You answer in a clear arc and sound engaged at the end, but
                  the middle speeds up and picks up fillers while your eyes
                  leave the camera.
                </p>
                <ul className="score-rows">
                  {scores.map((item, index) => (
                    <li className="score-row" key={item.name}>
                      <span className="score-name">{item.name}</span>
                      <span
                        className={`score-meter is-${item.tone}`}
                        role="img"
                        aria-label={`${item.name} ${item.score} out of 10`}
                      >
                        <span
                          style={{
                            "--meter": item.score / 10,
                            "--meter-index": index,
                          }}
                        />
                      </span>
                      <span className={`score-grade is-${item.tone}`}>
                        {item.grade}
                      </span>
                      <span className={`score-value is-${item.tone}`}>
                        {item.score}/10
                      </span>
                    </li>
                  ))}
                </ul>
                <ul className="moment-list">
                  {moments.map((moment) => (
                    <li key={`${moment.time}-${moment.label}`}>
                      <span className="score-time">{moment.time}</span>
                      <span>
                        <strong>{moment.label}.</strong> {moment.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </article>

            <article
              className="deep-card reveal"
              data-reveal=""
              style={{ "--reveal-delay": "90ms" }}
            >
              <h3>Coach Chat</h3>
              <p>
                Ask why a grade landed where it did, or what to try at a
                flagged moment. The conversation already includes the video and
                the critique.
              </p>
              <div className="chat-preview" aria-label="Sample coach chat">
                <p className="preview-kicker">Sample conversation</p>
                <div className="chat-preview-bubble is-user">
                  <span>You</span>
                  <p>Why did this grade land where it did?</p>
                </div>
                <div className="chat-preview-bubble is-model">
                  <span>Gemini</span>
                  <p>
                    You start steady, then rush from about{" "}
                    <span className="score-time">0:11</span> to{" "}
                    <span className="score-time">0:19</span>. Slow that stretch,
                    bring your eyes back to the lens after{" "}
                    <span className="score-time">0:22</span>, and swap the
                    “uh” stretch from <span className="score-time">0:24</span>{" "}
                    to <span className="score-time">0:29</span> for a short
                    pause.
                  </p>
                </div>
                <p className="chat-preview-hint">
                  Follow-ups stay on this recording, including a grade, a
                  timestamp, or what to try next.
                </p>
              </div>
            </article>
          </div>
        </div>
      </section>
    </div>
  );
};

export default LandingPage;
