import { VIDEOS_BUCKET, recordingObjectPath } from "./logActions.js";

// The videos bucket is private. Logs keep the object's public-style URL as a
// stable identifier (local scores are matched by it), and playback uses a
// short-lived signed URL created for the signed-in owner.
export const SIGNED_URL_SECONDS = 60 * 60;

const BUCKET_LINK_MARKER = `/storage/v1/object/public/${VIDEOS_BUCKET}/`;

export function isBucketLink(link) {
  return typeof link === "string" && link.includes(BUCKET_LINK_MARKER);
}

/** Signed playback URLs for the given logs, keyed by each log's `link`. */
export async function signRecordingUrls(client, logs, expiresIn = SIGNED_URL_SECONDS) {
  const linkByPath = new Map();
  for (const log of Array.isArray(logs) ? logs : []) {
    if (!isBucketLink(log?.link)) continue;
    const path = recordingObjectPath(log.date, log.link);
    if (path) linkByPath.set(path, log.link);
  }
  if (linkByPath.size === 0) return {};

  try {
    const { data, error } = await client.storage
      .from(VIDEOS_BUCKET)
      .createSignedUrls([...linkByPath.keys()], expiresIn);
    if (error || !Array.isArray(data)) return {};
    const urls = {};
    for (const item of data) {
      const link = linkByPath.get(item?.path);
      if (link && item.signedUrl && !item.error) urls[link] = item.signedUrl;
    }
    return urls;
  } catch {
    return {};
  }
}

/**
 * What a log card should play: the signed URL for a stored recording, the
 * link itself for sample or external videos, or "" when a stored recording
 * has no signed URL (it was deleted, or signing failed).
 */
export function playbackUrl(log, signedUrls = {}) {
  const link = log?.link;
  if (!link) return "";
  if (signedUrls[link]) return signedUrls[link];
  return isBucketLink(link) ? "" : link;
}
