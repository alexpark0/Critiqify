# Critiqify

Practice interview answers on video and get a graded critique of how you delivered them.

Record a response in the browser, then Critiqify sends that video (picture and microphone audio) to Google Gemini. Gemini grades cadence, eye contact, filler words, and intonation, and you can keep asking follow-up questions about that same recording.

Chrome, Edge, and Firefox record WebM. Safari and iOS, which can't record WebM, record MP4 instead. Gemini, the proxy, and storage accept both.

## Server setup

The browser never holds the Gemini API key. Every Gemini call goes to the `gemini` Supabase Edge Function ([supabase/functions/gemini](supabase/functions/gemini)), which checks the visitor's Supabase session, applies rate limits, and forwards the request to Google with a key kept as a server secret. Each browser signs in anonymously, and row-level security keeps every visitor's logs and recordings to themselves. Recordings live in a private bucket, play through signed links that expire after an hour, and are deleted after 30 days by the `retention` function.

One-time setup, with the [Supabase CLI](https://supabase.com/docs/guides/cli) (`npx supabase …` works without installing it). The CLI targets a local stack by default, so hosted commands take `--remote`.

1. In the Supabase dashboard, turn on **Authentication → Sign In / Providers → Anonymous sign-ins**.
2. Link the project and apply the migrations in [supabase/migrations](supabase/migrations). You can also paste each file into the SQL editor, oldest first.
   ```bash
   supabase link --project-ref dciyttpbryiswtotblbz
   supabase db push --remote
   ```
3. Store the Gemini key ([Google AI Studio](https://aistudio.google.com/apikey)) and the origins the site is served from. Local dev origins (`localhost:5173`, `localhost:4173`) are allowed by default, and setting `ALLOWED_ORIGINS` replaces them, so list them again if you still need them.
   ```bash
   supabase secrets set GEMINI_API_KEY=<key> ALLOWED_ORIGINS=https://your-site.example,http://localhost:5173
   ```
4. Deploy both functions. Each checks its caller itself, so the gateway check is off ([config.jsonc](supabase/config.jsonc) sets this too).
   ```bash
   supabase functions deploy gemini --no-verify-jwt
   supabase functions deploy retention --no-verify-jwt
   ```

The second migration makes the bucket private, so deploy the app version that plays recordings through signed URLs before applying it. It also turns on `pg_cron` and `pg_net` and schedules the retention job for 04:17 UTC daily. The job authenticates with a random secret the migration stores in Vault, so there's nothing to copy by hand. To keep recordings for a different number of days, set `RETENTION_DAYS` on the function and change `RECORDING_RETENTION_DAYS` in `src/lib/supabaseConfig.js` so the app says the same thing.

If the project has legacy API keys turned off, also set `CRITIQIFY_SERVICE_KEY` to a secret key (`sb_secret_…`). Both functions use it.

Never put a key in a `VITE_` variable. Vite copies all of them into the public bundle. `npm run dev` and `npm run build` refuse to start if a `VITE_` variable looks like a secret, and the build fails if a key appears anywhere in its output.

## Limits

| What | Default | Change it with |
| --- | --- | --- |
| Gemini calls per user (critique attempts, follow-ups, sample questions) | 40 per hour, 200 per day | `LIMIT_GENERATE_PER_HOUR`, `LIMIT_GENERATE_PER_DAY` |
| Gemini calls across all users | 2000 per day | `LIMIT_GENERATE_GLOBAL_PER_DAY` |
| Files API uploads per user | 10 per hour, 40 per day | `LIMIT_UPLOAD_PER_HOUR`, `LIMIT_UPLOAD_PER_DAY` |
| Files API uploads across all users | 400 per day | `LIMIT_UPLOAD_GLOBAL_PER_DAY` |
| Output tokens per Gemini call | 16384 | `LIMIT_MAX_OUTPUT_TOKENS` |
| Recording size | 200 MB | `LIMIT_MAX_UPLOAD_BYTES` (also change `MAX_RECORDING_BYTES` in `src/lib/supabaseConfig.js` and the bucket limit) |
| Saved logs and recordings per user | 20 per hour, 200 total | the `private.video_*_allowed` functions in the migrations |
| Stored recordings per user | 500 MB | `private.video_upload_allowed()` (and `STORAGE_QUOTA_MB` in `src/lib/supabaseConfig.js`) |
| How long saved recordings and logs are kept | 30 days | `RETENTION_DAYS` on the retention function (and `RECORDING_RETENTION_DAYS`) |

Gemini limits are function secrets (`supabase secrets set LIMIT_GENERATE_PER_HOUR=60`). The proxy also accepts only the one model, drops tools and cached content, and refuses inline data or file references that aren't video uploaded through it. If the rate limiter can't be reached, it refuses the call rather than running without a cap. A visitor who hits a limit sees "Usage limit reached" with the time it resets.

Supabase's free plan includes 1 GB of storage and caps each upload at 50 MB, so a handful of active users can fill it. Lower the quota or move to a paid plan before inviting many people.

## Privacy

The Practice page shows a notice before the camera turns on for the first time: what gets recorded, that every finished recording goes to Gemini, and how long saved recordings are kept. An unsaved attempt stays in the browser tab when you open another page, and it is not written to the logs until you press Save. The [privacy notice](src/pages/PrivacyFooter.jsx) at the bottom of the landing page (`/#privacy`; `/privacy` redirects there) has the details, and **Delete all my data** at the bottom of the Logs page removes every recording, log, and local score and signs the browser out of its anonymous account. Gemini's own copies of uploaded clips expire after 48 hours.

On Gemini's free tier, Google may use what you send to improve its products. Recordings are interview videos of real people, so use a key from a Google Cloud project with billing turned on. Then update the privacy notice's Gemini paragraph to say so.

If the notice or the places recordings go change, update `RecordingNotice.jsx` and `PrivacyFooter.jsx` together, and bump `CONSENT_VERSION` in `src/privacy/consent.js` so everyone sees the notice again.

## Gemini

The app calls `gemini-3.5-flash-lite`. That model accepts video with audio and can return JSON that matches a response schema. `gemini-3.8-flash` is still listed, but free-tier `generateContent` calls to it come back HTTP 503, "This model is currently experiencing high demand," so critiques never start. Clips up to 10 MiB are sent inline, which keeps the base64 request under Gemini's 20MB limit. Larger recordings, up to 200 MB, are uploaded with the Gemini Files API. The proxy opens the upload session, and the browser sends the bytes straight to Google's one-time session URL, which needs no API key. Video uploads stay in a processing state after the bytes are stored, so Critiqify polls `files.get` until the file is `ACTIVE` before grading or starting the follow-up chat. That wait can take a few minutes and is shown as "Processing your video…". The page reports an error only if processing fails or that wait runs longer than five minutes.

`gemini-3.5-flash-lite` thinks by default, and those thinking tokens count toward the output limit. Critique requests set thinking to low and allow a larger output so the JSON is less likely to be cut off. Video parts ask for static processing, which keeps the frames and audio in one pass. That is the documented mode for a short clip. Leaving it unset means "whatever the model defaults to," and agentic navigation spends the same output budget on thought tokens.

If a response is empty, truncated, or not valid JSON, Critiqify retries a few times on its own before showing Try again. While that happens the status line says "Gemini's first answer couldn't be read. Trying again…". An HTTP error uses a different line, "Gemini returned an error. Trying again…", and the alert then quotes the API. A rejected model id, a rate limit, and a rejected request are named as such instead of a generic "couldn't finish." Open Error details on the page and the browser console if you need the raw payload. Every critique log line is prefixed with `[critiqify]` and includes the delivery mode (`inline` or `files`), the finish reason, and token counts.

The proxy forwards calls to the Gemini Developer API `v1beta` endpoint, `POST /v1beta/models/gemini-3.5-flash-lite:generateContent`. If the alert says the model was rejected, compare that id with the model list in Google AI Studio. A 503 that says the model is experiencing high demand is the model being overloaded, not a wrong URL. If it says the request was rate-limited, check the project's quota at [rate limits](https://aistudio.google.com/docs/rate-limits). A free-tier key can be out of daily quota even when the model name is still valid. Invalid keys still say the key was rejected. In that case, update the server secret with `supabase secrets set GEMINI_API_KEY=...`.

`VITE_MOCK_GEMINI=true` shows a sample critique and chat without calling Gemini or the proxy, which is useful before the server is set up. Leave it unset in a real deployment.

## Scripts

```bash
npm install
npm run dev
npm run build
npm test
```

Node 20 or newer. The video harness tests also need `ffmpeg` and `ffprobe` on the PATH.

`@supabase/supabase-js` is held at 2.58.x on purpose. It has no known vulnerabilities, it runs on Node 20, and it adds about 7 KB (gzipped) over the old 2.47 instead of the 27 KB that 2.109 adds. Releases from 2.110 on also require Node 22. Node 20 reached end of life in April 2026, so revisit this when the team moves to Node 22. The edge functions pin the same version.
