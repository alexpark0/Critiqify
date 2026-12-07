-- Private recordings, a per-user storage quota, and automatic deletion.
--
-- Apply this AFTER the app version that plays recordings through signed URLs
-- is live. Older versions play recordings from public URLs, which stop
-- working once the bucket is private.
--
-- Also deploy the retention function, which the daily job below calls:
--   supabase functions deploy retention --no-verify-jwt

-- ---------------------------------------------------------------------------
-- 1. Private bucket
-- ---------------------------------------------------------------------------

-- Recordings play through short-lived signed URLs that only the owner can
-- create (the owner-only select policy from the previous migration).
update storage.buckets set public = false where id = 'videos';

-- ---------------------------------------------------------------------------
-- 2. Per-user storage quota
-- ---------------------------------------------------------------------------

-- Replaces the version from 20261120000000. Grants carry over.
-- Keep the numbers in step with src/lib/supabaseConfig.js.
create or replace function private.video_upload_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select o.created_at, coalesce((o.metadata ->> 'size')::bigint, 0) as bytes
    from storage.objects o
    where o.bucket_id = 'videos'
      and (storage.foldername(o.name))[1] = auth.uid()::text
  )
  select
    (select count(*) from mine where created_at > now() - interval '1 hour') < 20
    and (select count(*) from mine) < 200
    -- The size of the file being uploaded isn't known yet, so one upload can
    -- go past the quota by up to the bucket's per-file limit.
    and (select coalesce(sum(bytes), 0) from mine) < 500::bigint * 1024 * 1024;
$$;

-- ---------------------------------------------------------------------------
-- 3. Retention: delete recordings and logs older than 30 days
-- ---------------------------------------------------------------------------

-- Storage objects can't be deleted with SQL (and that would orphan the files),
-- so a daily job calls the `retention` edge function, which deletes through
-- the Storage API. These two functions are for that edge function only.

create or replace function public.expired_recordings(p_cutoff timestamptz, p_limit integer default 500)
returns table (name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'videos' and o.created_at < p_cutoff
  order by o.created_at
  limit greatest(1, least(coalesce(p_limit, 500), 1000));
$$;

revoke all on function public.expired_recordings(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.expired_recordings(timestamptz, integer) to service_role;

-- The job proves it is the job with a random secret generated here and kept
-- in Vault. It never appears in the repo, and nobody has to copy it.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'critiqify_retention_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'critiqify_retention_secret',
      'Sent by the daily retention job to the retention edge function'
    );
  end if;
end $$;

create or replace function public.verify_retention_secret(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_secret, '') <> ''
    and exists (
      select 1 from vault.decrypted_secrets s
      where s.name = 'critiqify_retention_secret' and s.decrypted_secret = p_secret
    );
$$;

revoke all on function public.verify_retention_secret(text) from public, anon, authenticated;
grant execute on function public.verify_retention_secret(text) to service_role;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Daily at 04:17 UTC. Scheduling again with the same name replaces the job.
select cron.schedule(
  'critiqify-retention',
  '17 4 * * *',
  $job$
  select net.http_post(
    url := 'https://dciyttpbryiswtotblbz.supabase.co/functions/v1/retention',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-retention-secret', (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'critiqify_retention_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);
