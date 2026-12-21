\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
insert into public.owner_memberships(user_id) select id from auth.users;
select public.add_stream_recording('11111111-1111-4111-8111-111111111111', 'Private game', repeat('d',32), null) as recording \gset
select set_config('test.recording', :'recording', true);
set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select set_config('test.guest', public.create_guest_link(:'recording', 'Coach'), true);
select set_config('test.open', public.create_recording_share(:'recording'), true);
select set_config('test.one', public.create_moment_share(:'recording'), true);
select set_config('test.two', public.create_moment_share(:'recording'), true);
-- Another owner and signed-out visitors cannot make one.
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
do $$ begin
  begin perform public.create_moment_share(current_setting('test.recording')::uuid); raise exception 'Cross-owner moment link'; exception when insufficient_privilege then null; end;
end $$;
set local role anon;
do $$ begin
  begin perform public.create_moment_share(current_setting('test.recording')::uuid); raise exception 'Anonymous moment link'; exception when insufficient_privilege then null; end;
  -- Every link still works: none replaced another.
  if (select count(*) from unnest(array['open','one','two']) n, public.resolve_recording_share(current_setting('test.' || n)) r where r.unlimited) <> 3 then raise exception 'A link was replaced'; end if;
end $$;
set local role service_role;
do $$ begin
  if (select count(*) from unnest(array['b','c']) v, public.authorize_stream_share(current_setting('test.one'), repeat(v,64), true)) <> 2 then raise exception 'Moment link limited viewers'; end if;
end $$;
-- Stop sharing ends moment links and leaves guests alone.
set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select public.revoke_recording_share(:'recording');
set local role anon;
do $$ begin
  if exists(select 1 from unnest(array['open','one','two']) n, public.resolve_recording_share(current_setting('test.' || n))) then raise exception 'Stopped link resolved'; end if;
  if not exists(select 1 from public.resolve_recording_share(current_setting('test.guest'))) then raise exception 'Guest link stopped'; end if;
end $$;
-- So does replacing the link for anyone. A moment link alone counts as shared.
set local role authenticated;
select set_config('test.three', public.create_moment_share(:'recording'), true);
do $$ begin
  if not (select has_share from public.list_recordings()) then raise exception 'Moment link not shown as shared'; end if;
end $$;
select public.create_recording_share(:'recording');
set local role anon;
do $$ begin
  if exists(select 1 from public.resolve_recording_share(current_setting('test.three'))) then raise exception 'Replaced moment link resolved'; end if;
end $$;
reset role;
rollback;
\echo 'PASS: moment links are owner-only, additive, unlimited, and end with stop or replace'
