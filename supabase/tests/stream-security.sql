\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
insert into public.owner_memberships(user_id) select id from auth.users;
select public.add_stream_recording('11111111-1111-4111-8111-111111111111', 'Private game', repeat('d',32), null) as recording \gset
select set_config('test.recording', :'recording', true);
set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
-- A named guest link keeps the single-browser, two-hour session.
select public.create_guest_link(:'recording', 'Coach') as token \gset
select set_config('test.token', :'token', true);
-- The link for anyone is unlimited.
select public.create_recording_share(:'recording') as open_token \gset
select set_config('test.open_token', :'open_token', true);
do $$ begin
  begin
    perform public.add_stream_recording(auth.uid(), 'Bypass', repeat('e',32));
    raise exception 'Client bypassed provider verification';
  exception when insufficient_privilege then null; end;
end $$;
set local role anon;
do $$ begin
  if (select provider from public.resolve_recording_share(current_setting('test.token'))) <> 'stream' then raise exception 'Metadata unavailable'; end if;
  if (select unlimited from public.resolve_recording_share(current_setting('test.token'))) then raise exception 'Guest link reported unlimited'; end if;
  if not (select unlimited from public.resolve_recording_share(current_setting('test.open_token'))) then raise exception 'Open link not unlimited'; end if;
  begin
    perform public.authorize_stream_share(current_setting('test.open_token'), repeat('b',64), true);
    raise exception 'Client bypassed signing backend for open link';
  exception when insufficient_privilege then null; end;
  begin
    perform public.authorize_stream_share(current_setting('test.token'), repeat('b',64), true);
    raise exception 'Client bypassed signing backend';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.recording_shares;
    raise exception 'Session hashes exposed';
  exception when insufficient_privilege then null; end;
end $$;
set local role service_role;
do $$ declare v_end timestamptz; begin
  if exists(select 1 from public.authorize_stream_share(current_setting('test.token'), repeat('b',64), false)) then raise exception 'Renew started a session'; end if;
  if exists(select 1 from public.authorize_stream_share(current_setting('test.token'), null, true)) then raise exception 'Null session accepted'; end if;
  select session_expires_at into v_end from public.authorize_stream_share(current_setting('test.token'), repeat('b',64), true);
  if v_end is null or abs(extract(epoch from (v_end - statement_timestamp())) - 7200) > 1 then raise exception 'Wrong session deadline'; end if;
  if (select session_expires_at from public.authorize_stream_share(current_setting('test.token'), repeat('b',64), true)) <> v_end then raise exception 'Restart extended session'; end if;
  if (select session_expires_at from public.authorize_stream_share(current_setting('test.token'), repeat('b',64), false)) <> v_end then raise exception 'Renew extended session'; end if;
  if exists(select 1 from public.authorize_stream_share(current_setting('test.token'), repeat('c',64), true)) then raise exception 'Second browser claimed session'; end if;
  -- Any number of browsers play the open link, starting or renewing, with no deadline.
  if (select count(*) from public.authorize_stream_share(current_setting('test.open_token'), repeat('b',64), true) where session_expires_at is null) <> 1 then raise exception 'Open link refused first viewer'; end if;
  if (select count(*) from public.authorize_stream_share(current_setting('test.open_token'), repeat('c',64), true) where session_expires_at is null) <> 1 then raise exception 'Open link refused second viewer'; end if;
  if (select count(*) from public.authorize_stream_share(current_setting('test.open_token'), repeat('e',64), false) where session_expires_at is null) <> 1 then raise exception 'Open link refused renewal without start'; end if;
  if exists(select 1 from public.authorize_stream_share(current_setting('test.open_token'), null, true)) then raise exception 'Open link accepted null session'; end if;
end $$;
reset role;
do $$ begin
  if exists(select 1 from public.recording_shares where unlimited and session_hash is not null) then raise exception 'Open link recorded a session'; end if;
  if exists(select 1 from public.recording_shares where unlimited and guest_id is not null) then raise exception 'Guest link unlimited'; end if;
  begin
    update public.recording_shares set unlimited = true where guest_id is not null;
    raise exception 'Named link made unlimited';
  exception when check_violation then null; end;
  if exists(select 1 from public.recording_shares where unlimited and (start_before <> 'infinity' or session_expires_at is not null)) then raise exception 'Open link has a deadline'; end if;
end $$;
reset role;
update public.recording_shares set session_expires_at = statement_timestamp() - interval '1 second' where not unlimited;
set local role service_role;
do $$ begin
  if exists(select 1 from public.authorize_stream_share(current_setting('test.token'), repeat('b',64), true)) then raise exception 'Expired session restarted'; end if;
end $$;
set local role anon;
do $$ begin
  if exists(select 1 from public.resolve_recording_share(current_setting('test.token'))) then raise exception 'Expired link resolved'; end if;
  if not exists(select 1 from public.resolve_recording_share(current_setting('test.open_token'))) then raise exception 'Open link expired with guest session'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
do $$ begin
  if exists(select 1 from public.list_recordings()) then raise exception 'Cross-owner listing'; end if;
  begin
    perform public.create_recording_share(current_setting('test.recording')::uuid);
    raise exception 'Cross-owner replacement';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select public.create_guest_link(:'recording', 'Coach') as replacement \gset
select set_config('test.replacement', :'replacement', true);
select public.create_recording_share(:'recording') as open_replacement \gset
select set_config('test.open_replacement', :'open_replacement', true);
reset role;
update public.recording_shares set start_before = statement_timestamp() - interval '1 second' where revoked_at is null and not unlimited;
set local role service_role;
do $$ begin
  if exists(select 1 from public.authorize_stream_share(current_setting('test.replacement'), repeat('b',64), true)) then raise exception 'Unused link never expired'; end if;
  if exists(select 1 from public.authorize_stream_share(current_setting('test.token'), repeat('b',64), false)) then raise exception 'Old share survived rotation'; end if;
  if exists(select 1 from public.authorize_stream_share(current_setting('test.open_token'), repeat('b',64), false)) then raise exception 'Old open link survived replacement'; end if;
  if not exists(select 1 from public.authorize_stream_share(current_setting('test.open_replacement'), repeat('b',64), false)) then raise exception 'Open replacement unavailable'; end if;
end $$;
set local role anon;
do $$ begin
  if exists(select 1 from public.resolve_recording_share(current_setting('test.open_token'))) then raise exception 'Replaced open link resolved'; end if;
end $$;
reset role;
update public.recording_shares set start_before = statement_timestamp() + interval '1 day' where revoked_at is null and not unlimited;
set local role service_role;
select * from public.authorize_stream_share(:'replacement', repeat('b',64), true);
reset role;
update public.owner_memberships set enabled = false where user_id = '11111111-1111-4111-8111-111111111111';
set local role service_role;
do $$ begin
  if exists(select 1 from public.authorize_stream_share(current_setting('test.replacement'), repeat('b',64), false)) then raise exception 'Disabled owner session renewed'; end if;
  if exists(select 1 from public.authorize_stream_share(current_setting('test.open_replacement'), repeat('b',64), false)) then raise exception 'Disabled owner open link played'; end if;
end $$;
reset role;
update public.owner_memberships set enabled = true;
set local role authenticated;
select public.revoke_recording_share(:'recording');
set local role service_role;
do $$ begin
  if exists(select 1 from public.authorize_stream_share(current_setting('test.open_replacement'), repeat('b',64), false)) then raise exception 'Stopped open link played'; end if;
end $$;
set local role anon;
do $$ begin
  if exists(select 1 from public.resolve_recording_share(current_setting('test.open_replacement'))) then raise exception 'Stopped open link resolved'; end if;
end $$;
set local role authenticated;
select public.revoke_guest_link(:'recording', (select id from public.list_recording_guests(:'recording') limit 1));
set local role service_role;
do $$ begin
  if exists(select 1 from public.authorize_stream_share(current_setting('test.replacement'), repeat('b',64), false)) then raise exception 'Revoked session renewed'; end if;
end $$;
reset role;
rollback;
\echo 'PASS: Stream capability grants, guest single browser claim, fixed deadline, unused expiry, unlimited open link, rotation, revocation, disabled owner'
