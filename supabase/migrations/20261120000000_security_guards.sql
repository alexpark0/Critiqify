-- Critiqify security guards.
--
-- 1. Rate-limit counters for the gemini edge function (service role only).
-- 2. Per-user ownership and row-level security on public.videos, with a cap
--    on how many logs one visitor can save.
-- 3. Per-user folders, size and MIME limits, and an upload cap on the
--    videos storage bucket.
--
-- Before running: enable anonymous sign-ins in the Supabase dashboard
-- (Authentication > Sign In / Providers > Anonymous). Each browser gets its
-- own anonymous user, and these policies scope everything to that user.
--
-- This migration REPLACES every existing policy on public.videos and every
-- storage.objects policy that mentions the 'videos' bucket. Rows saved before
-- this migration have no user_id, so they stop showing up in the app. They
-- are still in the table and can be removed from the dashboard.

-- ---------------------------------------------------------------------------
-- 1. Rate limits
-- ---------------------------------------------------------------------------

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.rate_limit_hits (
  subject text not null,
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (subject, bucket, window_start)
);
alter table private.rate_limit_hits enable row level security;

-- Atomically counts one hit against every rule in p_rules, a JSON array of
-- {subject, bucket, window (seconds), limit}. If any rule would go over its
-- limit, none of the hits are recorded and the call is refused.
create or replace function public.consume_rate_limits(p_rules jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule jsonb;
  v_index integer := -1;
  v_window integer;
  v_limit integer;
  v_start timestamptz;
  v_hits integer;
  v_denied jsonb;
begin
  if jsonb_typeof(p_rules) is distinct from 'array' then
    raise exception 'p_rules must be a JSON array';
  end if;

  if random() < 0.02 then
    delete from private.rate_limit_hits where window_start < now() - interval '2 days';
  end if;

  begin
    for v_rule in select value from jsonb_array_elements(p_rules) loop
      v_index := v_index + 1;
      v_window := (v_rule ->> 'window')::integer;
      v_limit := (v_rule ->> 'limit')::integer;
      if v_window is null or v_window < 1 or v_limit is null or v_limit < 0
        or coalesce(v_rule ->> 'subject', '') = '' or coalesce(v_rule ->> 'bucket', '') = '' then
        raise exception 'invalid rate limit rule at index %', v_index;
      end if;

      v_start := to_timestamp(floor(extract(epoch from now()) / v_window) * v_window);

      insert into private.rate_limit_hits as h (subject, bucket, window_start, hits)
      values (v_rule ->> 'subject', v_rule ->> 'bucket', v_start, 1)
      on conflict (subject, bucket, window_start)
        do update set hits = h.hits + 1
      returning h.hits into v_hits;

      if v_hits > v_limit then
        v_denied := jsonb_build_object(
          'allowed', false,
          'rule', v_index,
          'reset_at', v_start + make_interval(secs => v_window)
        );
        raise exception using errcode = 'CR429', message = 'rate limited';
      end if;
    end loop;
  exception
    when sqlstate 'CR429' then
      -- Leaving this block rolls back every increment made inside it.
      return v_denied;
  end;

  return jsonb_build_object('allowed', true);
end;
$$;

revoke all on function public.consume_rate_limits(jsonb) from public, anon, authenticated;
grant execute on function public.consume_rate_limits(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 2. public.videos
-- ---------------------------------------------------------------------------

alter table public.videos
  add column if not exists user_id uuid default auth.uid() references auth.users (id) on delete cascade;
alter table public.videos
  add column if not exists created_at timestamptz not null default now();
create index if not exists videos_user_id_created_at_idx on public.videos (user_id, created_at desc);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'videos_text_lengths') then
    alter table public.videos
      add constraint videos_text_lengths check (
        char_length(coalesce(notes::text, '')) <= 20000
        and char_length(coalesce(link::text, '')) <= 2048
        and char_length(coalesce(date::text, '')) <= 64
      ) not valid;
  end if;
end $$;

-- Read-only checks used by the insert policies. They run as the table owner
-- so they can count the caller's rows without recursing into RLS.
create or replace function private.video_insert_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select count(*) from public.videos v
      where v.user_id = auth.uid() and v.created_at > now() - interval '1 hour') < 20
    and (select count(*) from public.videos v where v.user_id = auth.uid()) < 200;
$$;

create or replace function private.video_upload_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select count(*) from storage.objects o
      where o.bucket_id = 'videos'
        and (storage.foldername(o.name))[1] = auth.uid()::text
        and o.created_at > now() - interval '1 hour') < 20
    and (select count(*) from storage.objects o
      where o.bucket_id = 'videos'
        and (storage.foldername(o.name))[1] = auth.uid()::text) < 200;
$$;

revoke all on function private.video_insert_allowed() from public, anon;
revoke all on function private.video_upload_allowed() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.video_insert_allowed() to authenticated;
grant execute on function private.video_upload_allowed() to authenticated;

do $$
declare
  p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'videos' loop
    execute format('drop policy %I on public.videos', p.policyname);
  end loop;
end $$;

alter table public.videos enable row level security;

create policy "videos: owner can read"
  on public.videos for select to authenticated
  using (user_id = (select auth.uid()));

create policy "videos: owner can insert within limits"
  on public.videos for insert to authenticated
  with check (user_id = (select auth.uid()) and private.video_insert_allowed());

create policy "videos: owner can update"
  on public.videos for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "videos: owner can delete"
  on public.videos for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 3. storage bucket: videos
-- ---------------------------------------------------------------------------

-- 200 MB matches the proxy's upload cap. The project-wide upload limit
-- (50 MB on the free plan) still applies on top of this.
update storage.buckets
set file_size_limit = 200 * 1024 * 1024,
    allowed_mime_types = array['video/webm', 'video/mp4', 'video/quicktime']
where id = 'videos';

do $$
declare
  p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) like '%''videos''%'
  loop
    execute format('drop policy %I on storage.objects', p.policyname);
  end loop;
end $$;

create policy "videos bucket: owner can upload within limits"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'videos'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and private.video_upload_allowed()
  );

create policy "videos bucket: owner can read"
  on storage.objects for select to authenticated
  using (bucket_id = 'videos' and (storage.foldername(name))[1] = (select auth.uid()::text));

create policy "videos bucket: owner can delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'videos' and (storage.foldername(name))[1] = (select auth.uid()::text));
