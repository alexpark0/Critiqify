import { useState } from "react";
import PropTypes from "prop-types";
import {
  INTERVIEW_FIELDS,
  canContinueChoice,
  fieldById,
} from "../practice/interviewContext.js";

function initialMode(initial) {
  if (initial?.kind === "jd" && String(initial.jobDescription || "").trim()) return "jd";
  if (initial?.kind === "field" && fieldById(initial.fieldId)) return "field";
  return "";
}

const ContextPicker = ({ initial = null, onContinue }) => {
  const [fieldId, setFieldId] = useState(() =>
    initial?.kind === "field" && fieldById(initial.fieldId) ? initial.fieldId : "",
  );
  const [jobDescription, setJobDescription] = useState(() =>
    initial?.kind === "jd" ? initial.jobDescription || "" : "",
  );
  const [mode, setMode] = useState(() => initialMode(initial));
  const ready = canContinueChoice({ mode, fieldId, jobDescription });

  const selectField = (id) => {
    setFieldId(id);
    setMode("field");
  };

  const editDescription = (value) => {
    setJobDescription(value);
    if (value.trim()) setMode("jd");
    else setMode(fieldId ? "field" : "");
  };

  const submit = (event) => {
    event.preventDefault();
    if (!ready) return;
    if (mode === "field") onContinue?.({ kind: "field", fieldId });
    else onContinue?.({ kind: "jd", jobDescription });
  };

  let hint = "Choose a field or paste a job description to continue.";
  if (mode === "jd") hint = "Continue will use this job description.";
  else if (mode === "field" && jobDescription.trim()) hint = "Continue will use the selected field.";

  return (
    <form className="context-page" onSubmit={submit}>
      <h1>What are you practicing for?</h1>
      <p className="context-lede">
        Choose a field, or paste a job description. Sample questions, the critique, and coach
        chat follow that choice.
      </p>
      <div className="context-grid" role="radiogroup" aria-label="Interview field">
        {INTERVIEW_FIELDS.map((field) => {
          const selected = mode === "field" && fieldId === field.id;
          return (
            <button
              key={field.id}
              type="button"
              role="radio"
              aria-checked={selected}
              className={selected ? "context-card is-selected" : "context-card"}
              onClick={() => selectField(field.id)}
            >
              <span className="context-card-title">{field.label}</span>
              <span className="context-card-blurb">{field.blurb}</span>
            </button>
          );
        })}
      </div>
      <p className="context-or">or</p>
      <div className={mode === "jd" ? "field context-jd is-selected" : "field context-jd"}>
        <label htmlFor="job-description">Paste a job description</label>
        <textarea
          id="job-description"
          rows={5}
          maxLength={8000}
          value={jobDescription}
          placeholder="Paste the posting here if you want questions and feedback for that role."
          onChange={(event) => editDescription(event.target.value)}
        />
      </div>
      <p className="context-hint" id="context-hint">
        {hint}
      </p>
      <div className="context-actions">
        <button type="submit" disabled={!ready} aria-describedby="context-hint">
          Continue
        </button>
      </div>
    </form>
  );
};

export default ContextPicker;

ContextPicker.propTypes = {
  initial: PropTypes.shape({
    kind: PropTypes.string,
    fieldId: PropTypes.string,
    jobDescription: PropTypes.string,
  }),
  onContinue: PropTypes.func,
};
