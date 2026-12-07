// Which container the browser records in, and how to recognize the result.
//
// Chrome, Edge, and Firefox record WebM. Safari, and some browsers on iOS,
// only record MP4. Gemini, the Supabase bucket, and the proxy accept both.

/** Tried in order. WebM first keeps today's behavior where it works. */
export const RECORDER_MIME_CANDIDATES = Object.freeze([
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4",
]);

/**
 * The first candidate the browser can record, or "" to let the browser pick
 * its own default. Pass MediaRecorder.isTypeSupported.
 */
export function pickRecorderMimeType(isTypeSupported) {
  if (typeof isTypeSupported !== "function") return "";
  for (const type of RECORDER_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(type)) return type;
    } catch {
      // Some browsers throw for codec strings they don't parse.
    }
  }
  return "";
}

function baseType(mimeType) {
  return typeof mimeType === "string" ? mimeType.split(";")[0].trim().toLowerCase() : "";
}

export function fileExtensionFor(mimeType) {
  const base = baseType(mimeType);
  if (base === "video/mp4") return "mp4";
  if (base === "video/quicktime") return "mov";
  return "webm";
}

/** The <source type> for a stored recording, from its URL or path. */
export function videoTypeForUrl(url) {
  const path = String(url || "").split(/[?#]/)[0].toLowerCase();
  if (path.endsWith(".mp4")) return "video/mp4";
  if (path.endsWith(".mov")) return "video/quicktime";
  return "video/webm";
}

function isWebm(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
}

function isMp4(bytes) {
  // ISO base media files start with a box whose type (bytes 4-7) is "ftyp".
  return bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

/**
 * The base type of a finished recording. Uses what the recorder reported,
 * and falls back to the file header when the browser didn't say.
 */
export function recordingTypeFor(bytes, declaredType) {
  const base = baseType(declaredType);
  if (base === "video/webm" || base === "video/mp4" || base === "video/quicktime") return base;
  return isMp4(bytes) ? "video/mp4" : "video/webm";
}

/**
 * True when the first bytes of a recording look like a finished video file
 * in the container the recorder said it used. Unknown types accept either.
 */
export function looksLikeRecording(bytes, mimeType) {
  const base = baseType(mimeType);
  if (base === "video/webm") return isWebm(bytes);
  if (base === "video/mp4" || base === "video/quicktime") return isMp4(bytes);
  return isWebm(bytes) || isMp4(bytes);
}
