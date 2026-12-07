// Both values are public by design. The publishable key only identifies the
// project. What a visitor can read or write is decided by the row-level
// security policies in supabase/migrations, not by keeping these secret.
// Never put a secret key (sb_secret_... or service_role) in browser code.
export const SUPABASE_URL = "https://dciyttpbryiswtotblbz.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_mWYgc6UT2RSMdpQc8L193A_svC6fGND";

export const VIDEOS_BUCKET = "videos";

// Matches the bucket's file_size_limit and the Gemini proxy's upload cap.
export const MAX_RECORDING_BYTES = 200 * 1024 * 1024;

// Shown to people in the recording notice, the privacy page, and save errors.
// The server enforces them: keep these equal to RETENTION_DAYS in the
// retention function and to the limits in private.video_upload_allowed().
export const RECORDING_RETENTION_DAYS = 30;
export const STORAGE_QUOTA_MB = 500;
export const SAVES_PER_HOUR = 20;
