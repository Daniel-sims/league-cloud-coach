-- The link for anyone (no guest name) is now unlimited for Stream recordings:
-- no browser claim, no two-hour session, no seven-day start window. Any number
-- of people can watch until the owner stops sharing or replaces the link.
-- Named guest links keep their single-browser, two-hour session. Links created
-- before this migration keep the rules they were sent with.
--
-- An unlimited share has start_before = 'infinity' and never gains a session,
-- so every existing capability check, coalesce(session_expires_at, start_before)
-- > now, keeps accepting it until revocation without being rewritten.
alter table public.recording_shares add column unlimited boolean not null default false;
alter table public.recording_shares add constraint share_unlimited_unnamed
  check (not unlimited or (guest_id is null and start_before = 'infinity'));

create or replace function public.create_recording_share(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_user uuid := coach_private.require_owner(); v_token text;
begin
  perform 1 from public.recordings where id = p_id and owner_id = v_user for update;
  if not found then raise exception 'Recording unavailable' using errcode = '42501'; end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  update public.recording_shares set revoked_at = now() where recording_id = p_id and revoked_at is null and guest_id is null;
  insert into public.recording_shares(recording_id, token_hash, unlimited, start_before)
    values(p_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), true, 'infinity');
  return v_token;
end;
$$;

-- An unlimited share signs leases for any viewer and never records a session.
create or replace function public.authorize_stream_share(p_token text, p_session text, p_start boolean default false)
returns table(stream_video_id text, session_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_share public.recording_shares; v_video text;
begin
  if p_token is null or p_session is null or p_token !~ '^[a-f0-9]{64}$' or p_session !~ '^[a-f0-9]{64}$' then return; end if;
  select s.* into v_share from public.recording_shares s
    join public.recordings r on r.id = s.recording_id
    join public.owner_memberships m on m.user_id = r.owner_id and m.enabled
    where s.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and s.revoked_at is null and r.provider = 'stream' for update of s;
  if not found then return; end if;
  if v_share.unlimited then
    if coalesce(v_share.session_expires_at, v_share.start_before) <= statement_timestamp() then return; end if;
    select r.stream_video_id into v_video from public.recordings r where r.id = v_share.recording_id;
    return query select v_video, null::timestamptz;
    return;
  end if;
  if v_share.session_hash is null then
    if not p_start or v_share.start_before <= statement_timestamp() then return; end if;
    update public.recording_shares set
      session_hash = encode(extensions.digest(p_session, 'sha256'), 'hex'),
      session_expires_at = statement_timestamp() + interval '2 hours'
      where id = v_share.id returning * into v_share;
  end if;
  if v_share.session_hash <> encode(extensions.digest(p_session, 'sha256'), 'hex')
    or v_share.session_expires_at <= statement_timestamp() then return; end if;
  select r.stream_video_id into v_video from public.recordings r where r.id = v_share.recording_id;
  return query select v_video, v_share.session_expires_at;
end;
$$;
revoke all on function public.authorize_stream_share(text,text,boolean) from public, anon, authenticated;
grant execute on function public.authorize_stream_share(text,text,boolean) to service_role;

-- Resolution tells the watch page it can play without a Start session step.
drop function public.resolve_recording_share(text);
create function public.resolve_recording_share(p_token text)
returns table(title text, youtube_video_id text, recorded_on date, provider text, stream_video_id text,
  session_expires_at timestamptz, guest_name text, guest_key text, unlimited boolean)
language sql stable security definer set search_path = '' as $$
  select r.title, r.youtube_video_id, r.recorded_on, r.provider, r.stream_video_id, s.session_expires_at,
    g.name, g.author_key, s.unlimited
  from public.recording_shares s join public.recordings r on r.id = s.recording_id
  join public.owner_memberships m on m.user_id = r.owner_id and m.enabled
  left join public.recording_guests g on g.id = s.guest_id
  where p_token ~ '^[a-f0-9]{64}$' and s.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and s.revoked_at is null
    and (r.provider = 'youtube' or coalesce(s.session_expires_at, s.start_before) > statement_timestamp());
$$;
revoke all on function public.resolve_recording_share(text) from public, anon, authenticated;
grant execute on function public.resolve_recording_share(text) to anon, authenticated;
