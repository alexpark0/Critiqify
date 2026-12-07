import assert from "node:assert/strict";
import test from "node:test";
import { SIGNED_URL_SECONDS, isBucketLink, playbackUrl, signRecordingUrls } from "./recordingUrls.js";

const BASE = "https://dciyttpbryiswtotblbz.supabase.co/storage/v1/object/public/videos";
const owned = { id: 1, date: "12-6-2026-21.38.30", link: `${BASE}/u-1/12-6-2026-21.38.30.webm` };
const mp4 = { id: 2, date: "12-6-2026-21.40.00", link: `${BASE}/u-1/12-6-2026-21.40.00.mp4` };
const legacy = { id: 3, date: "10-26-2026-09.15.00", link: `${BASE}/10-26-2026-09.15.00.webm` };
const sample = { id: null, date: "", link: "/demo-take.webm" };

function signingClient({ fail = false, missing = [] } = {}) {
  const requests = [];
  return {
    requests,
    storage: {
      from: (bucket) => ({
        createSignedUrls: async (paths, expiresIn) => {
          requests.push({ bucket, paths, expiresIn });
          if (fail) return { data: null, error: { message: "nope" } };
          return {
            data: paths.map((path) =>
              missing.includes(path)
                ? { path, signedUrl: null, error: "Object not found" }
                : { path, signedUrl: `https://signed.example/${path}?token=t`, error: null },
            ),
            error: null,
          };
        },
      }),
    },
  };
}

test("stored recordings get one batch of signed URLs keyed by their link", async () => {
  const client = signingClient();
  const urls = await signRecordingUrls(client, [owned, mp4, legacy, sample]);
  assert.equal(client.requests.length, 1);
  assert.deepEqual(client.requests[0], {
    bucket: "videos",
    paths: ["u-1/12-6-2026-21.38.30.webm", "u-1/12-6-2026-21.40.00.mp4", "10-26-2026-09.15.00.webm"],
    expiresIn: SIGNED_URL_SECONDS,
  });
  assert.equal(urls[owned.link], "https://signed.example/u-1/12-6-2026-21.38.30.webm?token=t");
  assert.equal(urls[sample.link], undefined, "sample videos aren't in the bucket");
});

test("a missing object or a failed request leaves no URL instead of throwing", async () => {
  const partial = await signRecordingUrls(signingClient({ missing: ["u-1/12-6-2026-21.40.00.mp4"] }), [owned, mp4]);
  assert.ok(partial[owned.link]);
  assert.equal(partial[mp4.link], undefined);
  assert.deepEqual(await signRecordingUrls(signingClient({ fail: true }), [owned]), {});
  assert.deepEqual(await signRecordingUrls(signingClient(), []), {});
});

test("playback uses the signed URL, never the private bucket's public URL", () => {
  const urls = { [owned.link]: "https://signed.example/owned" };
  assert.equal(playbackUrl(owned, urls), "https://signed.example/owned");
  assert.equal(playbackUrl(mp4, urls), "", "no signed URL means nothing playable");
  assert.equal(playbackUrl(sample, urls), "/demo-take.webm", "sample videos play directly");
  assert.equal(playbackUrl({ link: "" }, urls), "");
  assert.equal(isBucketLink(owned.link), true);
  assert.equal(isBucketLink("https://cdn.example/a.webm"), false);
});
