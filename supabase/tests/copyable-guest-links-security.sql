\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('41111111-1111-4111-8111-111111111111'),('42222222-2222-4222-8222-222222222222');
insert into public.owner_memberships(user_id,enabled) select id,true from auth.users;
select public.add_stream_recording('41111111-1111-4111-8111-111111111111','Copyable links',repeat('e',32),null) as recording \gset
select set_config('test.recording', :'recording',true);
set local role authenticated;
select set_config('request.jwt.claim.sub','41111111-1111-4111-8111-111111111111',true);
select set_config('test.sam', public.create_guest_link(:'recording','Sam'),true);
select set_config('test.riley', public.create_guest_link(:'recording','Riley'),true);
-- Each person's own link comes back, every time it is listed.
do $$ begin
  if (select token from public.list_recording_guests(current_setting('test.recording')::uuid) where name = 'Sam') is distinct from current_setting('test.sam')
    or (select token from public.list_recording_guests(current_setting('test.recording')::uuid) where name = 'Riley') is distinct from current_setting('test.riley')
    then raise exception 'Guest links not copyable per person'; end if;
  begin perform 1 from coach_private.guest_link_tokens; raise exception 'Direct token access'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','42222222-2222-4222-8222-222222222222',true);
do $$ begin
  begin perform public.list_recording_guests(current_setting('test.recording')::uuid); raise exception 'Cross-owner tokens'; exception when insufficient_privilege then null; end;
end $$;
set local role anon;
do $$ begin
  begin perform public.list_recording_guests(current_setting('test.recording')::uuid); raise exception 'Anonymous tokens'; exception when insufficient_privilege then null; end;
  begin perform 1 from coach_private.guest_link_tokens; raise exception 'Anonymous direct token access'; exception when insufficient_privilege then null; end;
end $$;
-- Replacing one person's link swaps their token and leaves the other's.
set local role authenticated;
select set_config('request.jwt.claim.sub','41111111-1111-4111-8111-111111111111',true);
select set_config('test.sam2', public.create_guest_link(:'recording','sam'),true);
do $$ begin
  if (select token from public.list_recording_guests(current_setting('test.recording')::uuid) where name = 'Sam') is distinct from current_setting('test.sam2')
    or (select token from public.list_recording_guests(current_setting('test.recording')::uuid) where name = 'Riley') is distinct from current_setting('test.riley')
    then raise exception 'Replacement mixed up tokens'; end if;
end $$;
select id as riley_id from public.list_recording_guests(:'recording') where name = 'Riley' \gset
select public.revoke_guest_link(:'recording',:'riley_id');
do $$ begin
  if (select token from public.list_recording_guests(current_setting('test.recording')::uuid) where name = 'Riley') is not null then raise exception 'Stopped link still copyable'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from coach_private.guest_link_tokens) <> 1 then raise exception 'Revoked tokens kept'; end if;
end $$;
-- An expired link is reported and not offered; one without a stored token stays active.
update public.recording_shares set start_before = now() - interval '1 minute' where revoked_at is null;
set local role authenticated;
do $$ begin
  if not exists(select 1 from public.list_recording_guests(current_setting('test.recording')::uuid) where name = 'Sam' and active and expired and token is null) then raise exception 'Expired link offered'; end if;
end $$;
reset role;
update public.recording_shares set start_before = now() + interval '1 day' where revoked_at is null;
delete from coach_private.guest_link_tokens;
set local role authenticated;
do $$ begin
  if not exists(select 1 from public.list_recording_guests(current_setting('test.recording')::uuid) where name = 'Sam' and active and not expired and token is null) then raise exception 'Older link misreported'; end if;
end $$;
reset role;
rollback;
\echo 'PASS: guest links are copyable per person by their owner only, and erased when stopped or replaced'
