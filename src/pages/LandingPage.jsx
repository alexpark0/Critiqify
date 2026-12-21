import "./LandingPage.css";
import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { IoIosArrowDown } from "react-icons/io";
import PrivacyFooter from "./PrivacyFooter";

const steps = [
  {
    title: "Get a sample question",
    body: "Choose a field or paste a job description, then get a question that fits.",
    image: "/landing/sample-question.webp",
    alt: "Practice teleprompter showing a sample interview question",
    width: 1056,
    height: 334,
  },
  {
    title: "Record your answer",
    body: "Turn on the camera and microphone, then capture your response.",
    image: "/landing/recorder.webp",
    alt: "Recorded practice answer with the playback scrubber and timeline markers",
    width: 992,
    height: 558,
  },
  {
    title: "Get your graded critique",
    body: "See cadence, eye contact, filler words, and intonation, with notes on specific moments.",
    image: "/landing/critique.webp",
    alt: "Cadence scorecard with a B grade, timestamped notes, and a tip",
    width: 606,
    height: 808,
  },
  {
    title: "Chat with the AI",
    body: "Ask follow-ups about this recording and dig deeper into the feedback.",
    image: "/landing/chat.webp",
    alt: "Coach chat answering a follow-up about this recording",
    width: 682,
    height: 1152,
  },
];

const scores = [
  { name: "Cadence", grade: "B", score: 7, tone: "strong" },
  { name: "Eye contact", grade: "C", score: 6, tone: "flag" },
  { name: "Filler words", grade: "C", score: 5, tone: "flag" },
  { name: "Intonation", grade: "B", score: 8, tone: "strong" },
];

const LandingPage = () => {
  const { hash } = useLocation();

  useEffect(() => {
    if (hash !== "#privacy") return;
    document.getElementById("privacy")?.scrollIntoView();
  }, [hash]);

  const scrollToHowTo = () => {
    document.getElementById("how-to")?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="landing">
      <section className="hero" aria-labelledby="hero-title">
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
          <aside className="score-preview" aria-label="Sample critique">
            <p className="score-preview-kicker">Sample critique</p>
            <ul className="score-rows">
              {scores.map((item) => (
                <li className="score-row" key={item.name}>
                  <span className="score-name">{item.name}</span>
                  <span
                    className={`score-meter is-${item.tone}`}
                    role="img"
                    aria-label={`${item.name} ${item.score} out of 10`}
                  >
                    <span style={{ width: `${item.score * 10}%` }} />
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
          <h2 id="how-to-title">How to use</h2>
          <p className="how-to-lede">
            Four steps from a practice question to a conversation about your
            answer.
          </p>
          <ol className="how-steps">
            {steps.map((step, index) => (
              <li key={step.title}>
                <figure className="how-step-shot">
                  <img
                    src={step.image}
                    alt={step.alt}
                    width={step.width}
                    height={step.height}
                  />
                </figure>
                <div className="how-step-copy">
                  <span className="how-step-index" aria-hidden="true">
                    {index + 1}
                  </span>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <Link to="/practice" className="button how-to-action">
            Start practicing
          </Link>
        </div>
      </section>
      <PrivacyFooter />
    </div>
  );
};

export default LandingPage;
