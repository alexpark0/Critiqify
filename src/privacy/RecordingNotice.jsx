import PropTypes from "prop-types";
import { RECORDING_RETENTION_DAYS } from "../lib/supabaseConfig.js";

/**
 * Shown in place of the camera button until this browser has read it.
 * Keep it in step with the landing-page privacy notice, and bump
 * CONSENT_VERSION in consent.js when the substance changes.
 */
const RecordingNotice = ({ onAccept, busy = false }) => (
  <section
    className="recording-notice"
    aria-labelledby="recording-notice-heading"
  >
    <h3 id="recording-notice-heading">Before you record</h3>
    <ul>
      <li>
        Critiqify records video and audio from your camera and microphone.
      </li>
      <li>
        When you stop recording, the clip is sent to Google&rsquo;s Gemini API
        to generate your critique.
      </li>
      <li>
        A recording is added to your logs only if you press Save. Until then
        this browser tab keeps the attempt, and it is not stored on
        Critiqify&rsquo;s servers. A saved recording is visible only to this
        browser and is deleted after {RECORDING_RETENTION_DAYS} days.
      </li>
      <li>You can delete everything at any time from the Logs page.</li>
    </ul>
    <button type="button" onClick={onAccept} disabled={busy}>
      I understand. Turn on my camera
    </button>
  </section>
);

RecordingNotice.propTypes = {
  onAccept: PropTypes.func.isRequired,
  busy: PropTypes.bool,
};

export default RecordingNotice;
