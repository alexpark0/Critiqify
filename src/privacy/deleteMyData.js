import { VIDEOS_BUCKET, VIDEOS_TABLE } from "../logs/logActions.js";
import { SCORE_STORAGE_KEY } from "../practice/practiceStats.js";
import { CONSENT_KEY } from "./consent.js";

const LIST_PAGE = 100;
const REMOVE_BATCH = 100;

export const DELETE_ALL_COPY = {
  prompt:
    "Delete every saved recording and log, the scores saved on this device, and this browser's anonymous account? This can't be undone.",
  done: "All of your Critiqify data was deleted.",
  filesFailed: "Couldn't delete your recordings. Nothing else was deleted. Try again.",
  rowsFailed: "Your recordings were deleted, but the logs couldn't be. Try again to finish.",
  unreachable: "Couldn't reach the storage service. Check your connection and try again.",
};

/**
 * Deletes everything Critiqify keeps for this browser: the recordings in the
 * user's storage folder, their log rows, the scores and consent saved in
 * localStorage, and the anonymous session. Row-level security limits every
 * call to the signed-in user's own data.
 *
 * Recordings go first. If that fails, nothing else is touched, so a retry
 * still finds every log that points at a file.
 */
export async function deleteMyData({ client, storage } = {}) {
  let session = null;
  try {
    const { data } = await client.auth.getSession();
    session = data?.session ?? null;
  } catch {
    return { ok: false, message: DELETE_ALL_COPY.unreachable };
  }

  let removedFiles = 0;
  let removedRows = 0;
  if (session) {
    const uid = session.user.id;
    const bucket = client.storage.from(VIDEOS_BUCKET);
    try {
      const paths = [];
      for (let offset = 0; ; offset += LIST_PAGE) {
        const { data, error } = await bucket.list(uid, { limit: LIST_PAGE, offset });
        if (error) return { ok: false, message: DELETE_ALL_COPY.filesFailed };
        const page = Array.isArray(data) ? data : [];
        // Folders come back with a null id. Recordings sit directly in uid/.
        for (const item of page) if (item?.id && item.name) paths.push(`${uid}/${item.name}`);
        if (page.length < LIST_PAGE) break;
      }
      for (let index = 0; index < paths.length; index += REMOVE_BATCH) {
        const batch = paths.slice(index, index + REMOVE_BATCH);
        const { error } = await bucket.remove(batch);
        if (error) return { ok: false, removedFiles, message: DELETE_ALL_COPY.filesFailed };
        removedFiles += batch.length;
      }

      const { data: rows, error: rowError } = await client
        .from(VIDEOS_TABLE)
        .delete()
        .eq("user_id", uid)
        .select("id");
      if (rowError) return { ok: false, removedFiles, message: DELETE_ALL_COPY.rowsFailed };
      removedRows = Array.isArray(rows) ? rows.length : 0;
    } catch {
      return { ok: false, removedFiles, message: DELETE_ALL_COPY.unreachable };
    }
  }

  try {
    const local = storage ?? globalThis.localStorage;
    local?.removeItem(SCORE_STORAGE_KEY);
    local?.removeItem(CONSENT_KEY);
  } catch {
    // Storage may be blocked. There is nothing saved there in that case.
  }

  if (session) {
    try {
      await client.auth.signOut();
    } catch {
      // The data is gone either way. A stale session only identifies an empty account.
    }
  }

  return { ok: true, removedFiles, removedRows, message: DELETE_ALL_COPY.done };
}
