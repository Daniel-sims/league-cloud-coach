-- Play sessions replace Blocks. A session is a short, planned run of games:
-- a brief (the focus picked from the owner's in-game objectives), then for
-- each game a guided reflection, then a closing review whose "next session"
-- note opens the next brief. Owner-only, revision-checked like play_blocks.
--
-- play_blocks and its RPCs are left in place, unused, so no notes are lost.
create table public.play_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active','ended')),
  brief jsonb not null check (jsonb_typeof(brief) = 'object' and length(brief::text) <= 8000),
  planned_games integer not null check (planned_games between 1 and 10),
  games jsonb not null default '[]' check (jsonb_typeof(games) = 'array' and jsonb_array_length(games) <= 10),
  closing jsonb not null default '{}' check (jsonb_typeof(closing) = 'object' and length(closing::text) <= 12000),
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz,
  check ((status = 'ended') = (ended_at is not null))
);
create index play_sessions_owner on public.play_sessions(owner_id, created_at desc);
-- One session in progress per owner.
create unique index play_sessions_one_active on public.play_sessions(owner_id) where status = 'active';
alter table public.play_sessions enable row level security;
revoke all on public.play_sessions from public, anon, authenticated;

create function coach_private.play_session_json(s public.play_sessions) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('id',s.id,'status',s.status,'brief',s.brief,'plannedGames',s.planned_games,
    'games',s.games,'closing',s.closing,'revision',s.revision,'createdAt',s.created_at,
    'updatedAt',s.updated_at,'endedAt',s.ended_at);
$$;
revoke all on function coach_private.play_session_json(public.play_sessions) from public, anon, authenticated;

create function public.list_play_sessions() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_owner uuid := coach_private.require_owner();
begin
  return coalesce((select jsonb_agg(coach_private.play_session_json(s) order by s.created_at desc)
    from public.play_sessions s where s.owner_id = v_owner), '[]'::jsonb);
end; $$;

-- The brief's carryIn is the owner's last "next session" note, copied here so
-- each session keeps what it actually opened with.
create function public.start_play_session(p_brief jsonb, p_planned_games integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := coach_private.require_owner(); v_row public.play_sessions; v_carry text;
begin
  if p_brief is null or jsonb_typeof(p_brief) <> 'object' or length(p_brief::text) > 6000
    or jsonb_typeof(p_brief->'focus') <> 'object' or jsonb_typeof(p_brief->'focus'->'title') <> 'string'
    or length(btrim(p_brief->'focus'->>'title')) not between 1 and 200
    or p_planned_games is null or p_planned_games not between 1 and 10 then
    raise exception 'Session brief is malformed' using errcode = '22023';
  end if;
  if exists (select 1 from public.play_sessions where owner_id = v_owner and status = 'active') then
    raise exception 'A session is already in progress' using errcode = '55000';
  end if;
  if (select count(*) from public.play_sessions where owner_id = v_owner) >= 2000 then
    raise exception 'Session limit reached' using errcode = '54000';
  end if;
  select btrim(s.closing->>'next') into v_carry from public.play_sessions s
    where s.owner_id = v_owner and s.status = 'ended' order by s.ended_at desc limit 1;
  insert into public.play_sessions(owner_id, brief, planned_games, games)
    values(v_owner, p_brief || jsonb_build_object('carryIn', coalesce(v_carry, '')), p_planned_games,
      jsonb_build_array(jsonb_build_object('id', gen_random_uuid()::text, 'startedAt', now())))
    returning * into v_row;
  return coach_private.play_session_json(v_row);
end; $$;

create function public.save_play_session(p_id uuid, p_revision bigint, p_status text, p_planned_games integer,
  p_games jsonb, p_closing jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := coach_private.require_owner(); v_row public.play_sessions; v_item jsonb;
begin
  if p_status is null or p_status not in ('active','ended') or p_planned_games is null
    or p_planned_games not between 1 and 10 or p_games is null or jsonb_typeof(p_games) <> 'array'
    or jsonb_array_length(p_games) > 10 or p_closing is null or jsonb_typeof(p_closing) <> 'object'
    or length(p_closing::text) > 12000 then
    raise exception 'Session is too large or malformed' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_games) loop
    if jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item->'id') <> 'string'
      or length(v_item->>'id') not between 1 and 64 or length(v_item::text) > 24000
      or (v_item ? 'match' and jsonb_typeof(v_item->'match') <> 'object')
      or (v_item ? 'reflection' and jsonb_typeof(v_item->'reflection') <> 'object') then
      raise exception 'Game entry is malformed' using errcode = '22023';
    end if;
  end loop;
  select * into v_row from public.play_sessions where id = p_id and owner_id = v_owner for update;
  if not found then raise exception 'Session unavailable' using errcode = '42501'; end if;
  if v_row.revision <> p_revision then
    raise exception 'This session changed in another tab. Reload to see the latest.' using errcode = '40001';
  end if;
  if v_row.status = 'ended' and p_status = 'active' then
    raise exception 'An ended session can''t be reopened' using errcode = '22023';
  end if;
  update public.play_sessions set status = p_status, planned_games = p_planned_games, games = p_games,
    closing = p_closing, revision = revision + 1, updated_at = now(),
    ended_at = case when p_status = 'ended' then coalesce(ended_at, now()) end
    where id = p_id returning * into v_row;
  return coach_private.play_session_json(v_row);
end; $$;

create function public.delete_play_session(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := coach_private.require_owner();
begin
  delete from public.play_sessions where id = p_id and owner_id = v_owner;
end; $$;

revoke all on function public.list_play_sessions(), public.start_play_session(jsonb,integer),
  public.save_play_session(uuid,bigint,text,integer,jsonb,jsonb), public.delete_play_session(uuid)
  from public, anon;
grant execute on function public.list_play_sessions(), public.start_play_session(jsonb,integer),
  public.save_play_session(uuid,bigint,text,integer,jsonb,jsonb), public.delete_play_session(uuid)
  to authenticated;
