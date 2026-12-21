-- Fewer, cheaper requests: bursty Riot pacing and one call per live review poll.

-- ——— Riot pacing ———
-- Riot counts requests per key and per host (europe, euw1, …), so each pair gets
-- its own budget instead of one queue for everything. A budget allows a burst of
-- 12, then one request every 1.4 s: at most 97 in any two minutes and 12 at once,
-- inside the standard 100 per two minutes and 20 per second. The old schedule
-- spaced every call, so the last players of a ten-player scoreboard waited past
-- the limit and were refused.
create table coach_private.riot_budgets (
  bucket text primary key check (length(bucket) between 1 and 100),
  next_at timestamptz not null
);
alter table coach_private.riot_budgets enable row level security;
revoke all on coach_private.riot_budgets from public, anon, authenticated;

drop function public.reserve_riot_request();
-- Returns how many ms to wait before sending, or -1 when the queue is too long.
-- The default bucket serves a function version deployed before this migration.
create function public.reserve_riot_request(p_bucket text default 'shared') returns integer
language plpgsql security definer set search_path = '' as $$
declare
  c_interval constant interval := interval '1400 milliseconds';
  c_burst constant interval := interval '15400 milliseconds'; -- 11 intervals: 12 at once
  v_next timestamptz; v_now timestamptz; v_wait integer;
begin
  insert into coach_private.riot_budgets(bucket, next_at) values (p_bucket, clock_timestamp())
    on conflict (bucket) do nothing;
  -- Keys rotate, so forget budgets nobody has used for a day.
  if found then
    delete from coach_private.riot_budgets where next_at < clock_timestamp() - interval '1 day';
  end if;
  select next_at into v_next from coach_private.riot_budgets where bucket = p_bucket for update;
  v_now := clock_timestamp();
  v_next := greatest(v_next, v_now);
  v_wait := greatest(0, ceil(extract(epoch from (v_next - c_burst - v_now)) * 1000)::integer);
  if v_wait > 20000 then return -1; end if;
  update coach_private.riot_budgets set next_at = v_next + c_interval where bucket = p_bucket;
  return v_wait;
end; $$;
revoke all on function public.reserve_riot_request(text) from public, anon, authenticated;
grant execute on function public.reserve_riot_request(text) to service_role;
drop table coach_private.riot_budget;

-- ——— Live review polling ———
-- The payload's fingerprint is kept with it, so a poll neither reads nor hashes
-- the ~45 KB payload when the caller already has it. Same md5 as before.
alter table public.recording_timelines
  add column review_version text generated always as (md5(review::text)) stored;

create function coach_private.review_since_json(p_recording uuid, p_owner boolean, p_viewer_hash text, p_version text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'matchId', t.match_id,
    'syncedAt', t.synced_at,
    'reviewVersion', t.review_version,
    'anchor', case when r.game_time_anchor_seconds is null then null else jsonb_build_object(
      'gameTimeSeconds', r.game_time_anchor_seconds,
      'videoOffsetSeconds', r.video_offset_anchor_seconds) end,
    'moments', coalesce((select jsonb_agg(jsonb_build_object(
        'id', k.id, 'videoMs', k.video_ms, 'note', k.note) order by k.video_ms, k.created_at)
      from public.recording_moments k where k.recording_id = r.id), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'videoMs', c.video_ms, 'kind', c.kind, 'body', c.body,
        'role', c.author_role, 'author', c.author_name, 'event', c.event_ref,
        'mine', case when p_owner then c.author_role = 'owner'
                     else p_viewer_hash is not null and c.author_key_hash = p_viewer_hash end,
        'createdAt', c.created_at, 'updatedAt', c.updated_at)
      order by c.video_ms, c.created_at)
      from public.recording_comments c where c.recording_id = r.id), '[]'::jsonb))
    || case when t.review_version = p_version then jsonb_build_object('reviewUnchanged', true)
            else jsonb_build_object('review', t.review) end
  from public.recordings r left join public.recording_timelines t on t.recording_id = r.id
  where r.id = p_recording;
$$;
revoke all on function coach_private.review_since_json(uuid, boolean, text, text) from public, anon, authenticated;

-- Tabs opened before this release keep polling these; same access rules and reply.
create or replace function public.get_recording_review_since(p_id uuid, p_review_version text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return coach_private.review_since_json(coach_private.owned_recording(p_id), true, null, p_review_version);
end;
$$;
create or replace function public.get_shared_review_since(p_token text, p_author_key text default null,
  p_review_version text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_recording uuid := coach_private.shared_recording(p_token);
begin
  if v_recording is null then return null; end if;
  return coach_private.review_since_json(v_recording, false,
    case when p_author_key ~ '^[a-f0-9]{64}$' then coach_private.author_hash(p_author_key) end,
    p_review_version);
end;
$$;
drop function coach_private.review_since(jsonb, text);

-- The review, its captures (metadata only) and the notes in one call; the page
-- used to poll for each separately.
create function public.get_recording_live(p_id uuid, p_review_version text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_recording uuid := coach_private.owned_recording(p_id);
begin
  return coach_private.review_since_json(v_recording, true, null, p_review_version)
    || jsonb_build_object(
      'captures', public.list_recording_captures(v_recording),
      'notes', coach_private.notes_json(v_recording, true, null));
end;
$$;
-- Invalid, revoked or expired links return null.
create function public.get_shared_live(p_token text, p_author_key text default null,
  p_review_version text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_recording uuid := coach_private.shared_recording(p_token); v_key text; v_hash text;
begin
  if v_recording is null then return null; end if;
  if p_author_key ~ '^[a-f0-9]{64}$' then
    v_key := p_author_key;
    v_hash := coach_private.author_hash(p_author_key);
  end if;
  return coach_private.review_since_json(v_recording, false, v_hash, p_review_version)
    || jsonb_build_object(
      'captures', public.list_recording_captures(null, p_token, v_key),
      'notes', coach_private.notes_json(v_recording, false, v_hash));
end;
$$;
revoke all on function public.get_recording_live(uuid, text),
  public.get_shared_live(text, text, text) from public, anon, authenticated;
grant execute on function public.get_recording_live(uuid, text) to authenticated;
grant execute on function public.get_shared_live(text, text, text) to anon, authenticated;
