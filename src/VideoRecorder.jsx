import { forwardRef, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import { DEMO_VIDEO_SRC } from "./demo/demoMode.js";
import { normalizeVideoMimeType } from "./gemini/critiqueFormat.js";
import SampleQuestion from "./gemini/SampleQuestion.jsx";
import { ensureSession, isPolicyRejection, supabase } from "./lib/supabase.js";
import {
  MAX_RECORDING_BYTES,
  SAVES_PER_HOUR,
  STORAGE_QUOTA_MB,
  VIDEOS_BUCKET,
} from "./lib/supabaseConfig.js";
import RecordedPlayer from "./playback/RecordedPlayer.jsx";
import { hasConsent, recordConsent } from "./privacy/consent.js";
import RecordingNotice from "./privacy/RecordingNotice.jsx";
import {
  fileExtensionFor,
  looksLikeRecording,
  pickRecorderMimeType,
  recordingTypeFor,
} from "./record/recordingFormat.js";

const SAVE_LIMIT_MESSAGE = `Couldn't save this recording. You may have reached a storage limit (${SAVES_PER_HOUR} saves per hour or ${STORAGE_QUOTA_MB} MB in total). Delete older recordings on the Logs page and try again.`;

function formatStamp(now = new Date()) {
  const month = now.getMonth() + 1;
  const date = now.getDate();
  const year = now.getFullYear();
  const hours = now.getHours().toString().padStart(2, "0");
  const minutes = now.getMinutes().toString().padStart(2, "0");
  const seconds = now.getSeconds().toString().padStart(2, "0");
  return `${month}-${date}-${year}-${hours}.${minutes}.${seconds}`;
}

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

async function readHeader(blob) {
  return new Uint8Array(await blob.slice(0, 12).arrayBuffer());
}

function supportedRecorderType() {
  const recorder = window.MediaRecorder;
  if (typeof recorder?.isTypeSupported !== "function") return "";
  return pickRecorderMimeType((type) => recorder.isTypeSupported(type));
}

const VideoRecorder = forwardRef(function VideoRecorder(
  {
    onRecordingReady,
    question = "",
    onQuestion,
    markers = [],
    activeCategory = "all",
    demo = false,
    onTakeSaved,
    prompts = null,
    memoryKey = "",
    audience = "",
    jobDescription = "",
    questionLocked = false,
    questionNote = "",
    leading = null,
    restoredTake = null,
    notes: notesProp,
    onNotes,
    onDiscard,
  },
  ref,
) {
  const liveVideoRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const recordedUrlRef = useRef(restoredTake?.url || null);
  const externalUrlRef = useRef(restoredTake?.url || "");
  const notesControlled = typeof onNotes === "function";

  const [permission, setPermission] = useState(false);
  const [recordingStatus, setRecordingStatus] = useState("inactive");
  const [recordedVideo, setRecordedVideo] = useState(restoredTake?.url || null);
  const [videoFile, setVideoFile] = useState(restoredTake?.file || null);
  const [date, setDate] = useState(restoredTake?.id || null);
  const [notesState, setNotesState] = useState(
    notesControlled ? "" : notesProp || "",
  );
  const notes = notesControlled ? notesProp || "" : notesState;
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState("idle");
  const [saveError, setSaveError] = useState("");
  const [isRequesting, setIsRequesting] = useState(false);
  const [consented, setConsented] = useState(() => hasConsent());
  const [elapsed, setElapsed] = useState(0);
  const [playbackSeconds, setPlaybackSeconds] = useState(0);
  const requestingRef = useRef(false);
  const mountedRef = useRef(true);
  const onReadyRef = useRef(onRecordingReady);
  onReadyRef.current = onRecordingReady;

  useEffect(() => {
    const video = liveVideoRef.current;
    if (!video || !streamRef.current || recordedVideo) return;
    video.srcObject = streamRef.current;
    const playAttempt = video.play();
    if (playAttempt) playAttempt.catch(() => {});
  }, [permission, recordedVideo, recordingStatus]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      stopStream(streamRef.current);
      if (
        recordedUrlRef.current &&
        recordedUrlRef.current !== externalUrlRef.current
      ) {
        URL.revokeObjectURL(recordedUrlRef.current);
      }
    };
  }, []);

  const restoredUrl = restoredTake?.url || "";
  const restoredId = restoredTake?.id || "";
  const restoredFile = restoredTake?.file || null;

  useEffect(() => {
    if (demo) return;
    if (!restoredUrl) {
      // A locally finished take still owns its URL until the parent adopts it.
      // Only drop the preview when the parent used to be showing one.
      if (!externalUrlRef.current) return;
      if (
        recordedUrlRef.current &&
        recordedUrlRef.current !== externalUrlRef.current
      ) {
        URL.revokeObjectURL(recordedUrlRef.current);
      }
      recordedUrlRef.current = null;
      externalUrlRef.current = "";
      setRecordedVideo(null);
      setVideoFile(null);
      setDate(null);
      setSaveState("idle");
      setSaveError("");
      return;
    }
    if (
      externalUrlRef.current === restoredUrl &&
      recordedUrlRef.current === restoredUrl
    )
      return;
    if (
      recordedUrlRef.current &&
      recordedUrlRef.current !== restoredUrl &&
      recordedUrlRef.current !== externalUrlRef.current
    ) {
      URL.revokeObjectURL(recordedUrlRef.current);
    }
    externalUrlRef.current = restoredUrl;
    recordedUrlRef.current = restoredUrl;
    setRecordedVideo(restoredUrl);
    setVideoFile(restoredFile);
    setDate(restoredId);
  }, [demo, restoredUrl, restoredId, restoredFile]);

  useEffect(() => {
    if (recordingStatus !== "recording") return undefined;
    const started = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => {
      setElapsed((Date.now() - started) / 1000);
    }, 250);
    return () => window.clearInterval(timer);
  }, [recordingStatus]);

  useEffect(() => {
    if (!demo) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch(DEMO_VIDEO_SRC);
        if (!response.ok) throw new Error("missing demo");
        const blob = await response.blob();
        if (cancelled) return;
        const typed = blob.type
          ? blob
          : new Blob([blob], { type: "video/webm" });
        const stamp = "10-26-2026-09.15.00";
        const file = new File([typed], `${stamp}.webm`, {
          type: typed.type || "video/webm",
        });
        const url = URL.createObjectURL(typed);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        if (recordedUrlRef.current) URL.revokeObjectURL(recordedUrlRef.current);
        recordedUrlRef.current = url;
        setRecordedVideo(url);
        setVideoFile(file);
        setDate(stamp);
        setPermission(false);
        setRecordingStatus("inactive");
        onReadyRef.current?.(file, { id: stamp });
      } catch {
        if (!cancelled) setError("The sample recording could not be loaded.");
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [demo]);

  const releasePreview = () => {
    stopStream(streamRef.current);
    streamRef.current = null;
    if (liveVideoRef.current) liveVideoRef.current.srcObject = null;
  };

  const getCameraPermission = async () => {
    if (requestingRef.current) return;
    setError("");
    setSaveState("idle");
    setSaveError("");
    if (!("MediaRecorder" in window) || !navigator.mediaDevices?.getUserMedia) {
      setError(
        "This browser doesn't support recording. Try a current version of Chrome, Edge, Firefox, or Safari.",
      );
      return;
    }

    requestingRef.current = true;
    setIsRequesting(true);
    setRecordingStatus("inactive");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: true,
      });
      if (!mountedRef.current) {
        stopStream(stream);
        return;
      }
      releasePreview();
      if (
        recordedUrlRef.current &&
        recordedUrlRef.current !== externalUrlRef.current
      ) {
        URL.revokeObjectURL(recordedUrlRef.current);
      }
      recordedUrlRef.current = null;
      externalUrlRef.current = "";
      setRecordedVideo(null);
      setVideoFile(null);
      setDate(null);
      if (!notesControlled) setNotesState("");
      onRecordingReady?.(null);
      streamRef.current = stream;
      setPermission(true);
    } catch (err) {
      setPermission(false);
      const denied =
        err?.name === "NotAllowedError" || err?.name === "SecurityError";
      const missing = err?.name === "NotFoundError";
      setError(
        denied
          ? "Camera and microphone access was blocked. Allow access in the browser and try again."
          : missing
            ? "No camera or microphone was found on this device."
            : "Couldn't open the camera. Check that it isn't already in use.",
      );
    } finally {
      requestingRef.current = false;
      if (mountedRef.current) setIsRequesting(false);
    }
  };

  const acceptNoticeAndOpenCamera = () => {
    // If storage is blocked, consent still holds for this visit.
    recordConsent();
    setConsented(true);
    getCameraPermission();
  };

  const startRecording = () => {
    if (!streamRef.current) {
      setError("Turn the camera on before recording.");
      return;
    }
    setError("");
    chunksRef.current = [];
    try {
      // WebM where the browser supports it, MP4 otherwise (Safari, iOS).
      const preferredType = supportedRecorderType();
      const media = preferredType
        ? new MediaRecorder(streamRef.current, { mimeType: preferredType })
        : new MediaRecorder(streamRef.current);
      recorderRef.current = media;
      let settled = false;
      const settleRecording = async () => {
        if (settled) return;
        settled = true;
        if (!mountedRef.current) return;
        const chunks = chunksRef.current.splice(0);
        const rawBlob = new Blob(chunks);
        releasePreview();
        setPermission(false);
        setRecordingStatus("inactive");
        const header = await readHeader(rawBlob);
        const recordedType = recordingTypeFor(
          header,
          media.mimeType || preferredType,
        );
        const videoBlob = new Blob(chunks, { type: recordedType });
        if (videoBlob.size < 256 || !looksLikeRecording(header, recordedType)) {
          if (!mountedRef.current) return;
          setError("The recording didn't finish. Try again.");
          onRecordingReady?.(null);
          return;
        }
        const stamp = formatStamp();
        const videoUrl = URL.createObjectURL(videoBlob);
        const file = new File(
          [videoBlob],
          `${stamp}.${fileExtensionFor(recordedType)}`,
          {
            type: recordedType,
          },
        );
        if (!mountedRef.current) {
          URL.revokeObjectURL(videoUrl);
          return;
        }
        if (recordedUrlRef.current) URL.revokeObjectURL(recordedUrlRef.current);
        recordedUrlRef.current = videoUrl;
        setRecordedVideo(videoUrl);
        setVideoFile(file);
        setDate(stamp);
        onRecordingReady?.(file, { id: stamp });
      };
      media.ondataavailable = (event) => {
        if (!event.data || event.data.size === 0) return;
        chunksRef.current.push(event.data);
      };
      media.onstop = () => {
        // The last chunk can arrive after `stop` in some browsers. Wait so the
        // blob Gemini receives is the full recording, not a partial one.
        window.setTimeout(() => {
          settleRecording();
        }, 250);
      };
      media.start(1000);
      setRecordingStatus("recording");
    } catch {
      setRecordingStatus("inactive");
      setError("Recording couldn't start in this browser.");
    }
  };

  const stopRecording = () => {
    const media = recorderRef.current;
    if (!media || media.state === "inactive") return;
    try {
      if (media.state === "recording") media.requestData();
    } catch {
      // stop() still flushes whatever is buffered.
    }
    media.stop();
  };

  async function storeData(userId, url, noteText, stamp) {
    const { error: insertError } = await supabase.from("videos").insert({
      user_id: userId,
      date: stamp,
      link: url,
      notes: noteText,
    });
    return insertError;
  }

  async function uploadVideo(file, noteText) {
    if (!file || !date) {
      setSaveState("error");
      setSaveError("Record a video before saving.");
      return;
    }
    if (file.size > MAX_RECORDING_BYTES) {
      setSaveState("error");
      setSaveError(
        `This recording is larger than the ${Math.floor(MAX_RECORDING_BYTES / (1024 * 1024))} MB save limit.`,
      );
      return;
    }
    setSaveState("saving");
    setSaveError("");
    try {
      let session;
      try {
        session = await ensureSession();
      } catch {
        setSaveState("error");
        setSaveError(
          "Couldn't start a Critiqify session. Reload the page and try again.",
        );
        return;
      }
      // Storage policies only let a user write inside their own folder.
      const path = `${session.user.id}/${date}.${fileExtensionFor(file.type)}`;
      const { error: uploadError } = await supabase.storage
        .from(VIDEOS_BUCKET)
        .upload(path, file, {
          contentType: normalizeVideoMimeType(file.type),
          upsert: false,
        });
      if (uploadError) {
        setSaveState("error");
        setSaveError(
          isPolicyRejection(uploadError)
            ? SAVE_LIMIT_MESSAGE
            : "Couldn't upload this recording. The storage service may be unavailable.",
        );
        return;
      }
      // The bucket is private, so this URL doesn't play anything. It's the
      // log's stable identifier (local scores match on it), and the Logs
      // page derives the storage path from it to create signed URLs.
      const vidURL = supabase.storage.from(VIDEOS_BUCKET).getPublicUrl(path)
        .data.publicUrl;
      const insertError = await storeData(
        session.user.id,
        vidURL,
        noteText ?? "",
        date,
      );
      if (insertError) {
        // Don't leave an orphaned file behind if the log row was refused.
        await supabase.storage
          .from(VIDEOS_BUCKET)
          .remove([path])
          .catch(() => {});
        setSaveState("error");
        setSaveError(
          isPolicyRejection(insertError)
            ? SAVE_LIMIT_MESSAGE
            : "The video uploaded, but saving the notes failed. Try again.",
        );
        return;
      }
      setSaveState("saved");
      onTakeSaved?.({ id: date, url: vidURL });
    } catch {
      setSaveState("error");
      setSaveError(
        "Couldn't reach the storage service. Check your connection and try again.",
      );
    }
  }

  const updateNotes = (value) => {
    if (notesControlled) onNotes(value);
    else setNotesState(value);
  };

  const discardTake = () => {
    if (saveState === "saving") return;
    if (
      recordedUrlRef.current &&
      recordedUrlRef.current !== externalUrlRef.current
    ) {
      URL.revokeObjectURL(recordedUrlRef.current);
    }
    recordedUrlRef.current = null;
    externalUrlRef.current = "";
    setRecordedVideo(null);
    setVideoFile(null);
    setDate(null);
    if (!notesControlled) setNotesState("");
    setSaveState("idle");
    setSaveError("");
    onDiscard?.();
  };

  const timerMode =
    recordingStatus === "recording"
      ? "recording"
      : recordedVideo
        ? "playback"
        : "idle";

  return (
    <div className="recorder-stack">
      <div className="recorder-title-row">
        <h2 id="recorder-heading">Video Recorder</h2>
        {leading}
      </div>
      <SampleQuestion
        question={question}
        onQuestion={onQuestion}
        elapsedSeconds={elapsed}
        playbackSeconds={playbackSeconds}
        mode={timerMode}
        prompts={prompts}
        memoryKey={memoryKey}
        audience={audience}
        jobDescription={jobDescription}
        locked={questionLocked}
        note={questionNote}
      />
      {error ? (
        <p className="status status-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="preview-fit">
        {!recordedVideo ? (
          <div className="preview-frame">
            <video
              ref={liveVideoRef}
              autoPlay
              muted
              playsInline
              className="live-player"
            />
            {!permission ? (
              <p className="preview-hint">Camera preview will show here.</p>
            ) : null}
          </div>
        ) : (
          <RecordedPlayer
            ref={ref}
            src={recordedVideo}
            markers={markers}
            activeCategory={activeCategory}
            onTimeUpdate={setPlaybackSeconds}
          />
        )}
      </div>
      {!demo && !consented && !permission && recordingStatus !== "recording" ? (
        <RecordingNotice
          onAccept={acceptNoticeAndOpenCamera}
          busy={isRequesting}
        />
      ) : null}
      <div className="recorder-controls">
        {(demo || consented) &&
        !permission &&
        recordingStatus !== "recording" ? (
          <button
            onClick={getCameraPermission}
            type="button"
            disabled={isRequesting}
          >
            {isRequesting ? "Opening camera…" : "Get Camera"}
          </button>
        ) : null}
        {permission && recordingStatus === "inactive" ? (
          <button onClick={startRecording} type="button">
            Start Recording
          </button>
        ) : null}
        {recordingStatus === "recording" ? (
          <button onClick={stopRecording} type="button" className="button-stop">
            Stop Recording
          </button>
        ) : null}
      </div>

      {recordedVideo ? (
        <div className="recorded-player">
          <div className="field">
            <label htmlFor="video-notes">Notes</label>
            <textarea
              id="video-notes"
              rows={3}
              placeholder="Enter notes here"
              value={notes}
              onChange={(event) => updateNotes(event.target.value)}
            />
          </div>
          <div className="recorder-controls">
            <button
              className="button-save"
              type="button"
              onClick={() => uploadVideo(videoFile, notes)}
              disabled={saveState === "saving"}
            >
              {saveState === "saving" ? "Saving…" : "Save"}
            </button>
            <button
              className="button-quiet"
              type="button"
              onClick={discardTake}
              disabled={saveState === "saving"}
            >
              Discard
            </button>
          </div>
          {saveState === "saving" ? (
            <p className="status" role="status">
              Uploading your recording…
            </p>
          ) : null}
          {saveState === "saved" ? (
            <p className="status status-ok" role="status">
              Saved. Find it on the <Link to="/logs">Logs</Link> page.
            </p>
          ) : null}
          {saveState === "error" ? (
            <p className="status status-error" role="alert">
              {saveError}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

export default VideoRecorder;

VideoRecorder.propTypes = {
  onRecordingReady: PropTypes.func,
  question: PropTypes.string,
  onQuestion: PropTypes.func,
  markers: PropTypes.array,
  activeCategory: PropTypes.string,
  demo: PropTypes.bool,
  onTakeSaved: PropTypes.func,
  prompts: PropTypes.array,
  memoryKey: PropTypes.string,
  audience: PropTypes.string,
  jobDescription: PropTypes.string,
  questionLocked: PropTypes.bool,
  questionNote: PropTypes.string,
  leading: PropTypes.node,
  restoredTake: PropTypes.shape({
    url: PropTypes.string,
    file: PropTypes.object,
    id: PropTypes.string,
  }),
  notes: PropTypes.string,
  onNotes: PropTypes.func,
  onDiscard: PropTypes.func,
};
