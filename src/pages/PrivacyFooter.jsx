import { Link } from "react-router-dom";
import {
  RECORDING_RETENTION_DAYS,
  STORAGE_QUOTA_MB,
} from "../lib/supabaseConfig.js";
import "./PrivacyFooter.css";

const GEMINI_TERMS_URL = "https://ai.google.dev/gemini-api/terms";

// Keep this notice, RecordingNotice.jsx, and the README's Privacy section in
// step. If where recordings go changes, also bump CONSENT_VERSION.
const PrivacyFooter = () => (
  <footer
    className="privacy-footer"
    id="privacy"
    aria-labelledby="privacy-title"
  >
    <div className="privacy-footer-inner">
      <h2 id="privacy-title">Privacy Notice</h2>
      <p className="privacy-updated">Last updated December 6, 2026</p>
      <p className="privacy-lede">
        Critiqify is a practice tool. This page explains what it collects, where
        that data goes, and how to delete it.
      </p>

      <div className="privacy-sections">
        <section>
          <h3>What Critiqify collects</h3>
          <ul>
            <li>The video and audio you record on the Practice page.</li>
            <li>The notes you type and the critique scores for each take.</li>
            <li>
              An anonymous account ID for this browser. Critiqify never asks for
              your name or email address.
            </li>
          </ul>
        </section>

        <section>
          <h3>Where it goes</h3>
          <ul>
            <li>
              <strong>Google Gemini.</strong> Every recording you finish is sent
              to Google&rsquo;s Gemini API to generate its critique and answer
              your follow-up questions. Longer clips are uploaded to
              Gemini&rsquo;s file storage, which deletes them after 48 hours.
              Google processes this data under the{" "}
              <a
                href={GEMINI_TERMS_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                Gemini API terms
              </a>
              .
            </li>
            <li>
              <strong>Supabase.</strong> When you press Save, the recording and
              your notes are stored with Supabase, Critiqify&rsquo;s database
              and file host. Storage is private. Only this browser&rsquo;s
              anonymous account can list or play your recordings, through links
              that expire after an hour. Like most web services, Supabase keeps
              standard request logs, such as IP addresses.
            </li>
            <li>
              <strong>Your browser.</strong> The latest unsaved attempt stays in
              this browser tab. Critique scores for saved takes, and a note that
              you have read the recording notice, are kept in this
              browser&rsquo;s local storage.
            </li>
          </ul>
        </section>

        <section>
          <h3>How long it&rsquo;s kept</h3>
          <ul>
            <li>
              Saved recordings and their logs are deleted automatically after{" "}
              {RECORDING_RETENTION_DAYS} days.
            </li>
            <li>
              Each browser can store up to {STORAGE_QUOTA_MB} MB of recordings.
            </li>
            <li>
              Recordings you don&rsquo;t save aren&rsquo;t stored by Critiqify.
              This browser tab keeps that attempt until you save it, discard it,
              start a new attempt, pick a new question, or close the tab.
            </li>
          </ul>
        </section>

        <section>
          <h3>Deleting your data</h3>
          <ul>
            <li>
              Delete a single log, and its recording, from the{" "}
              <Link to="/logs">Logs page</Link>.
            </li>
            <li>
              Use <strong>Delete all my data</strong> at the bottom of the Logs
              page to remove every saved recording, log, and score, and sign
              this browser out of its anonymous account.
            </li>
            <li>
              If you clear this browser&rsquo;s data, it loses access to your
              saved recordings. They are still deleted after{" "}
              {RECORDING_RETENTION_DAYS} days.
            </li>
          </ul>
        </section>
      </div>
      <p className="privacy-legal">© 2026 Critiqify</p>
    </div>
  </footer>
);

export default PrivacyFooter;
