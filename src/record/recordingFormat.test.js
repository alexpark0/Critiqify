import assert from "node:assert/strict";
import test from "node:test";
import {
  RECORDER_MIME_CANDIDATES,
  fileExtensionFor,
  looksLikeRecording,
  pickRecorderMimeType,
  recordingTypeFor,
  videoTypeForUrl,
} from "./recordingFormat.js";

const WEBM_HEADER = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]);
// 0x00000018 "ftyp" "isom": the start of an MP4 file.
const MP4_HEADER = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

test("Chrome-like browsers keep recording WebM", () => {
  assert.equal(pickRecorderMimeType(() => true), "video/webm;codecs=vp9,opus");
  assert.equal(pickRecorderMimeType((type) => type === "video/webm"), "video/webm");
});

test("a browser that can't record WebM falls back to MP4", () => {
  const safari = (type) => type.startsWith("video/mp4");
  assert.equal(pickRecorderMimeType(safari), "video/mp4;codecs=avc1.42E01E,mp4a.40.2");
  assert.equal(pickRecorderMimeType((type) => type === "video/mp4"), "video/mp4");
});

test("with no supported candidate or no isTypeSupported, the browser picks", () => {
  assert.equal(pickRecorderMimeType(() => false), "");
  assert.equal(pickRecorderMimeType(undefined), "");
  assert.equal(
    pickRecorderMimeType(() => {
      throw new Error("bad codec string");
    }),
    "",
  );
});

test("WebM is tried before MP4", () => {
  const firstMp4 = RECORDER_MIME_CANDIDATES.findIndex((type) => type.startsWith("video/mp4"));
  const lastWebm = RECORDER_MIME_CANDIDATES.findLastIndex((type) => type.startsWith("video/webm"));
  assert.ok(lastWebm < firstMp4);
});

test("file extensions and playback types follow the container", () => {
  assert.equal(fileExtensionFor("video/webm;codecs=vp8,opus"), "webm");
  assert.equal(fileExtensionFor("video/mp4;codecs=avc1"), "mp4");
  assert.equal(fileExtensionFor("video/quicktime"), "mov");
  assert.equal(fileExtensionFor(""), "webm");
  assert.equal(videoTypeForUrl("https://x.supabase.co/storage/v1/object/public/videos/u/12-6-2026.mp4"), "video/mp4");
  assert.equal(videoTypeForUrl("https://x/videos/u/a.webm?token=abc"), "video/webm");
  assert.equal(videoTypeForUrl("https://x/videos/u/a.MOV#t=3"), "video/quicktime");
  assert.equal(videoTypeForUrl(""), "video/webm");
});

test("a finished recording is recognized by its container header", () => {
  assert.equal(looksLikeRecording(WEBM_HEADER, "video/webm"), true);
  assert.equal(looksLikeRecording(MP4_HEADER, "video/mp4"), true);
  assert.equal(looksLikeRecording(MP4_HEADER, "video/quicktime"), true);
  assert.equal(looksLikeRecording(MP4_HEADER, "video/webm"), false, "the header has to match the type");
  assert.equal(looksLikeRecording(WEBM_HEADER, "video/mp4"), false);
  assert.equal(looksLikeRecording(MP4_HEADER, ""), true, "unknown types accept either container");
  assert.equal(looksLikeRecording(new Uint8Array([1, 2, 3]), "video/webm"), false);
});

test("the recording's type comes from the recorder, or from its header when the browser didn't say", () => {
  assert.equal(recordingTypeFor(WEBM_HEADER, "video/webm;codecs=vp9,opus"), "video/webm");
  assert.equal(recordingTypeFor(MP4_HEADER, "video/mp4;codecs=avc1"), "video/mp4");
  assert.equal(recordingTypeFor(MP4_HEADER, ""), "video/mp4");
  assert.equal(recordingTypeFor(WEBM_HEADER, ""), "video/webm");
  assert.equal(recordingTypeFor(MP4_HEADER, "video/x-matroska"), "video/mp4");
});
