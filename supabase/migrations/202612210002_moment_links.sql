-- "Share link at current time" makes an extra link for anyone. Tokens are kept
-- only as hashes, so an existing link can't be shown again, and replacing it
-- would break links already sent. Moment links therefore sit alongside it. The
-- time itself lives in the URL. Stopping or replacing the link for anyone ends
-- them too, because both revoke every share without a guest.
alter table public.recording_shares add column moment boolean not null default false;
alter table public.recording_shares add constraint share_moment_unlimited check (not moment or unlimited);
drop index public.recording_shares_one_open_idx;
create unique index recording_shares_one_open_idx on public.recording_shares(recording_id)
  where revoked_at is null and guest_id is null and not moment;

create function public.create_moment_share(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_user uuid := coach_private.require_owner(); v_token text;
begin
  perform 1 from public.recordings where id = p_id and owner_id = v_user for update;
  if not found then raise exception 'Recording unavailable' using errcode = '42501'; end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.recording_shares(recording_id, token_hash, unlimited, start_before, moment)
    values(p_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), true, 'infinity', true);
  return v_token;
end;
$$;
revoke all on function public.create_moment_share(uuid) from public, anon, authenticated;
grant execute on function public.create_moment_share(uuid) to authenticated;
