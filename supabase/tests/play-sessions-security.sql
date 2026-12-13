-- Run only against the disposable test database, after all migrations.
begin;
insert into auth.users(id) values('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222'),('33333333-3333-4333-8333-333333333333');
insert into public.owner_memberships(user_id,enabled) values('11111111-1111-4111-8111-111111111111',true),('22222222-2222-4222-8222-222222222222',true);
do $$ begin
  if has_table_privilege('anon','public.play_sessions','select') or has_table_privilege('authenticated','public.play_sessions','select')
    or has_table_privilege('authenticated','public.play_sessions','insert') then raise exception 'Direct session access'; end if;
  if has_function_privilege('anon','public.list_play_sessions()','execute')
    or has_function_privilege('anon','public.start_play_session(jsonb,integer)','execute')
    or has_function_privilege('anon','public.save_play_session(uuid,bigint,text,integer,jsonb,jsonb)','execute')
    then raise exception 'Anonymous session RPC'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select (public.start_play_session('{"focus":{"objectiveId":null,"title":"Track the jungler","details":""},"postGame":[]}',3)->>'id') as first \gset
select set_config('test.first', :'first', true);
do $$ declare v jsonb; begin
  v := (public.list_play_sessions())->0;
  if v->>'status' <> 'active' or jsonb_array_length(v->'games') <> 1 or v->'brief'->>'carryIn' <> '' then
    raise exception 'New session not started with one game';
  end if;
  begin perform public.start_play_session('{"focus":{"title":"Again"}}',3); raise exception 'Second active session'; exception when object_not_in_prerequisite_state then null; end;
  begin perform public.start_play_session('{"focus":{"title":"  "}}',3); raise exception 'Blank focus'; exception when invalid_parameter_value then null; end;
  v := public.save_play_session(current_setting('test.first')::uuid,1,'active',3,
    '[{"id":"g1","startedAt":"2026-12-13T10:00:00Z","reflection":{"focusRating":4,"answers":[]}}]','{}');
  if (v->>'revision')::int <> 2 then raise exception 'Revision not bumped'; end if;
  begin perform public.save_play_session(current_setting('test.first')::uuid,1,'active',3,'[]','{}'); raise exception 'Stale save'; exception when serialization_failure then null; end;
  begin perform public.save_play_session(current_setting('test.first')::uuid,2,'active',3,'[{"id":5}]','{}'); raise exception 'Malformed game'; exception when invalid_parameter_value then null; end;
  begin perform public.save_play_session(current_setting('test.first')::uuid,2,'active',11,'[]','{}'); raise exception 'Too many games'; exception when invalid_parameter_value then null; end;
  begin perform public.save_play_session(current_setting('test.first')::uuid,2,'active',3,
    jsonb_build_array(jsonb_build_object('id','g','note',repeat('x',30000))),'{}'); raise exception 'Oversized game'; exception when invalid_parameter_value then null; end;
  v := public.save_play_session(current_setting('test.first')::uuid,2,'ended',3,'[]','{"learned":"Ward earlier","next":"Ping before roaming"}');
  if v->>'endedAt' is null then raise exception 'End time not set'; end if;
  begin perform public.save_play_session(current_setting('test.first')::uuid,3,'active',3,'[]','{}'); raise exception 'Reopened'; exception when invalid_parameter_value then null; end;
  v := public.start_play_session('{"focus":{"title":"Next"}}',2);
  if v->'brief'->>'carryIn' <> 'Ping before roaming' then raise exception 'Next note not carried in'; end if;
  if jsonb_array_length(public.list_play_sessions()) <> 2 then raise exception 'Own sessions missing'; end if;
end $$;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$ begin
  if jsonb_array_length(public.list_play_sessions()) <> 0 then raise exception 'Cross-owner list leak'; end if;
  if public.start_play_session('{"focus":{"title":"Mine"}}',1)->'brief'->>'carryIn' <> '' then raise exception 'Carry-in crossed owners'; end if;
  begin perform public.save_play_session(current_setting('test.first')::uuid,3,'ended',3,'[]','{}'); raise exception 'Cross-owner write'; exception when insufficient_privilege then null; end;
  perform public.delete_play_session(current_setting('test.first')::uuid);
end $$;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$ begin
  if jsonb_array_length(public.list_play_sessions()) <> 2 then raise exception 'Cross-owner delete'; end if;
  perform public.delete_play_session(current_setting('test.first')::uuid);
  if jsonb_array_length(public.list_play_sessions()) <> 1 then raise exception 'Own delete failed'; end if;
end $$;
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
do $$ begin
  begin perform public.list_play_sessions(); raise exception 'Non-member read'; exception when insufficient_privilege then null; end;
end $$;
rollback;
\echo 'PASS: play sessions are owner-isolated, validated, revision-checked, one at a time and carry the next note forward'
