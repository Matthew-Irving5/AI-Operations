begin;
select no_plan();

create temporary table ai99_owner(id uuid primary key) on commit drop;
do $$
declare v_email text; v_id uuid;
begin
  select (regexp_match(pg_get_constraintdef(oid), $p$'([^']+)'$p$))[1]
    into v_email from pg_constraint
    where conrelid='public.app_users'::regclass and conname='app_users_email_check';
  select id into v_id from public.app_users where lower(email)=lower(v_email);
  if v_id is null then
    v_id := '00000000-0000-4000-8000-000000009901';
    insert into auth.users(id) values(v_id);
    insert into public.app_users(id,email,is_allowed) values(v_id,v_email,true);
  end if;
  insert into ai99_owner values(v_id);
end $$;

create temporary table ai99_baseline as
select (select count(*) from public.workflow_runs) as runs,
       (select count(*) from public.job_queue) as jobs,
       (select count(*) from public.conversation_messages) as messages,
       (select count(*) from public.source_objects) as sources;

select ok(not has_function_privilege('anon',
  'public.create_owned_conversation(uuid,public.conversation_origin_channel,text,text,uuid,text)','execute'),
  'anonymous callers cannot create conversations');
select ok(not has_function_privilege('authenticated',
  'public.create_owned_conversation(uuid,public.conversation_origin_channel,text,text,uuid,text)','execute'),
  'browser users cannot create conversations directly');
select ok(has_function_privilege('service_role',
  'public.create_owned_conversation(uuid,public.conversation_origin_channel,text,text,uuid,text)','execute'),
  'the verified service caller can create conversations');

create temporary table ai99_created as
select * from public.create_owned_conversation(
  (select id from ai99_owner),'gmail','finance','Synthetic subject',
  '00000000-0000-4000-8000-000000009902','ai99-thread');
select ok((select created from ai99_created), 'first Gmail create succeeds');
select ok((select c.status='open' and c.contract_version=1
  and c.current_manager_code=c.originating_manager_code
  and c.metadata='{}'::jsonb
  and c.execution_state_summary='{"state":null,"activeRunId":null,"updatedAt":null}'::jsonb
  from public.conversations c join ai99_created x on x.conversation_id=c.id),
  'conversation has canonical initial state');
select is((select count(*)::integer from public.conversation_participants p
  join ai99_created x on x.conversation_id=p.conversation_id
  where p.user_id=(select id from ai99_owner) and p.kind='user' and p.role='owner'),1,
  'owner is bound to the source principal');
select is((select count(*)::integer from public.conversation_participants p
  join ai99_created x on x.conversation_id=p.conversation_id
  where p.user_id=(select id from ai99_owner) and p.kind='manager'
    and p.role='member' and p.manager_code='finance'),1,
  'originating manager is a member');
select ok((select not r.created and r.conversation_id=x.conversation_id
  from public.create_owned_conversation((select id from ai99_owner),'gmail','finance',
    'Synthetic subject','00000000-0000-4000-8000-000000009902','ai99-thread') r
  cross join ai99_created x), 'identical Gmail retry returns the same conversation');
select is((select count(*)::integer from public.conversation_participants p
  join ai99_created x on x.conversation_id=p.conversation_id),2,
  'retry does not create additional participants');
select throws_ok($$select * from public.create_owned_conversation(
  (select id from ai99_owner),'gmail','health','Synthetic subject',
  '00000000-0000-4000-8000-000000009902','ai99-thread')$$,'23505','conversation_replay_conflict',
  'contradictory manager is rejected');
select throws_ok($$select * from public.create_owned_conversation(
  '00000000-0000-4000-8000-000000009999','gmail','finance','Synthetic subject',
  '00000000-0000-4000-8000-000000009902','ai99-thread')$$,'42501','conversation_owner_not_allowed',
  'unverified owner is rejected');
select throws_ok($$select * from public.create_owned_conversation(
  (select id from ai99_owner),'web_chat','finance','Synthetic subject',
  '00000000-0000-4000-8000-000000009902','ai99-thread')$$,'22023','invalid_conversation_input',
  'web creation rejects Gmail thread IDs');
select throws_ok($$select * from public.create_owned_conversation(
  (select id from ai99_owner),'web_chat','finance',' ',
  '00000000-0000-4000-8000-000000009902',null)$$,'22023','invalid_conversation_input',
  'blank subject is rejected');
select throws_ok($$select * from public.create_owned_conversation(
  (select id from ai99_owner),'web_chat','finance',repeat('x',999),
  '00000000-0000-4000-8000-000000009902',null)$$,'22023','invalid_conversation_input',
  'overlong subject is rejected');
select throws_ok($$select * from public.create_owned_conversation(
  (select id from ai99_owner),'gmail','finance','Synthetic subject',
  '00000000-0000-4000-8000-000000009902',repeat('x',256))$$,'22023','invalid_conversation_input',
  'overlong Gmail thread is rejected');
select throws_ok($$select * from public.create_owned_conversation(
  (select id from ai99_owner),'web_chat','unknown','Synthetic subject',
  '00000000-0000-4000-8000-000000009902',null)$$,'22023','conversation_manager_not_found',
  'unknown manager is rejected');
select ok((select created from public.create_owned_conversation(
  (select id from ai99_owner),'web_chat','personal','Synthetic web subject',
  '00000000-0000-4000-8000-000000009903',null)), 'web creation succeeds without Gmail identity');

do $$ begin
  perform set_config('ai99.owner',(select id::text from ai99_owner),true);
end $$;
set local role service_role;
select ok((select created from public.create_owned_conversation(
  current_setting('ai99.owner')::uuid,'web_chat','personal','Service-created subject',
  '00000000-0000-4000-8000-000000009905')), 'service role can execute the RPC');
reset role;

set local role authenticated;
select throws_ok($$select * from public.create_owned_conversation(
  current_setting('ai99.owner')::uuid,'web_chat','personal','Browser-created subject',
  '00000000-0000-4000-8000-000000009906')$$,'42501',null,
  'authenticated callers cannot execute the RPC');
reset role;
create function pg_temp.ai99_fail_manager() returns trigger language plpgsql as $$
begin
  if new.kind='manager' and new.manager_code='health' then
    raise exception using errcode='23514', message='synthetic_participant_failure';
  end if;
  return new;
end $$;
create trigger ai99_fail_manager before insert on public.conversation_participants
for each row execute function pg_temp.ai99_fail_manager();
select throws_ok($$select * from public.create_owned_conversation(
  (select id from ai99_owner),'gmail','health','Rollback subject',
  '00000000-0000-4000-8000-000000009904','ai99-rollback')$$,'23514','synthetic_participant_failure',
  'participant failure aborts creation');
select is((select count(*)::integer from public.conversations where gmail_thread_id='ai99-rollback'),0,
  'failed participant insertion leaves no conversation');
select is((select count(*)::integer from public.conversation_participants
  where conversation_id not in (select id from public.conversations)),0,
  'failed creation leaves no orphan participants');
select ok((select runs=(select count(*) from public.workflow_runs)
  and jobs=(select count(*) from public.job_queue)
  and messages=(select count(*) from public.conversation_messages)
  and sources=(select count(*) from public.source_objects) from ai99_baseline),
  'creation produces no runs, queue jobs, messages or source events');

select * from finish();
rollback;
