-- Each named guest's link can be copied again whenever the owner opens Share.
-- That needs the raw token, so an active guest link's token is now kept in a
-- private table that only the recording's owner can read, through
-- list_recording_guests. Lookups still go by hash. The link for anyone and
-- moment links are still stored only as hashes. Links made before this
-- migration keep working but can't be shown; replacing one makes it copyable.
create table coach_private.guest_link_tokens (
  share_id uuid primary key references public.recording_shares(id) on delete cascade,
  token text not null check (token ~ '^[a-f0-9]{64}$')
);
alter table coach_private.guest_link_tokens enable row level security;
revoke all on coach_private.guest_link_tokens from public, anon, authenticated;

-- A stopped or replaced link's token is erased, however it was revoked.
create function coach_private.forget_guest_link_token() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from coach_private.guest_link_tokens where share_id = new.id;
  return new;
end;
$$;
revoke all on function coach_private.forget_guest_link_token() from public, anon, authenticated;
create trigger forget_guest_link_token after update of revoked_at on public.recording_shares
  for each row when (new.revoked_at is not null) execute function coach_private.forget_guest_link_token();

create or replace function public.create_guest_link(p_id uuid, p_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_user uuid := coach_private.require_owner(); v_token text; v_guest uuid; v_key text; v_share uuid; v_name text := btrim(p_name);
begin
  if p_name is null or length(v_name) not between 1 and 40 then
    raise exception 'Enter a name for this guest' using errcode = '22023';
  end if;
  perform 1 from public.recordings where id = p_id and owner_id = v_user for update;
  if not found then raise exception 'Recording unavailable' using errcode = '42501'; end if;
  select id into v_guest from public.recording_guests where recording_id = p_id and lower(btrim(name)) = lower(v_name);
  if v_guest is null then
    if (select count(*) from public.recording_guests where recording_id = p_id) >= 20 then
      raise exception 'This recording already has 20 guests' using errcode = '54000';
    end if;
    v_key := encode(extensions.gen_random_bytes(32), 'hex');
    insert into public.recording_guests(recording_id, name, author_key, key_hash)
      values(p_id, v_name, v_key, encode(extensions.digest(v_key, 'sha256'), 'hex')) returning id into v_guest;
  else
    perform coach_private.rotate_guest_key(v_guest);
  end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  update public.recording_shares set revoked_at = now() where guest_id = v_guest and revoked_at is null;
  insert into public.recording_shares(recording_id, guest_id, token_hash)
    values(p_id, v_guest, encode(extensions.digest(v_token, 'sha256'), 'hex')) returning id into v_share;
  insert into coach_private.guest_link_tokens(share_id, token) values(v_share, v_token);
  return v_token;
end;
$$;

-- expired: a Stream link past its two-hour session or seven-day start window.
-- It can't be opened any more, so its token isn't offered for copying.
drop function public.list_recording_guests(uuid);
create function public.list_recording_guests(p_id uuid)
returns table(id uuid, name text, active boolean, link_created_at timestamptz, started_at timestamptz,
  expired boolean, token text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform coach_private.owned_recording(p_id);
  return query select g.id, g.name,
    s.id is not null, s.created_at, s.session_expires_at - interval '2 hours',
    coalesce(e.expired, false), case when not e.expired then t.token end
    from public.recording_guests g
    join public.recordings r on r.id = g.recording_id
    left join public.recording_shares s on s.guest_id = g.id and s.revoked_at is null
    left join coach_private.guest_link_tokens t on t.share_id = s.id
    cross join lateral (select r.provider = 'stream'
      and coalesce(s.session_expires_at, s.start_before) <= statement_timestamp() as expired) e
    where g.recording_id = p_id order by lower(g.name);
end;
$$;
revoke all on function public.list_recording_guests(uuid) from public, anon, authenticated;
grant execute on function public.list_recording_guests(uuid) to authenticated;
