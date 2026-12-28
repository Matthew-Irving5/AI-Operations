begin;
select plan(60);

select ok((select count(distinct m.code)=8 from public.manager_capabilities c join public.managers m on m.id=c.manager_id where c.contract_version=1), 'capabilities are seeded for all eight canonical managers');
select ok(has_column_privilege('service_role','public.managers','id','SELECT'), 'trusted fixture lookup can read manager IDs');
select ok(has_column_privilege('service_role','public.managers','code','SELECT'), 'trusted fixture lookup can filter by manager code');
select ok(not has_column_privilege('service_role','public.managers','configuration','SELECT'), 'trusted fixture lookup cannot read manager configuration');
select ok(not has_column_privilege('anon','public.managers','id','SELECT'), 'anonymous callers cannot read manager IDs');
select ok(has_table_privilege('service_role','public.actions','INSERT'), 'trusted fixture path can insert existing canonical actions');
select ok(not has_table_privilege('service_role','public.actions','SELECT'), 'service role has no broad action table read privilege');
select ok(has_column_privilege('service_role','public.actions','id','SELECT'), 'trusted idempotent action upsert can read its conflict key');
select ok(has_column_privilege('service_role','public.actions','user_id','SELECT'), 'trusted action readers can filter by owner');
select ok(has_column_privilege('service_role','public.actions','conversation_id','SELECT'), 'trusted fixture reader can filter by conversation');
select ok(has_column_privilege('service_role','public.actions','status','SELECT'), 'trusted action readers can filter or return status');
select ok(has_column_privilege('service_role','public.actions','approval_state','SELECT'), 'trusted fixture reader can return approval state');
select ok(has_column_privilege('service_role','public.actions','title','SELECT'), 'Apple bridge can return action titles');
select ok(has_column_privilege('service_role','public.actions','description','SELECT'), 'Apple bridge can return action descriptions');
select ok(has_column_privilege('service_role','public.actions','created_at','SELECT'), 'Apple bridge can order and return action creation times');
select ok(not has_column_privilege('service_role','public.actions','manager_id','SELECT'), 'service role cannot read unrelated action manager fields');
select ok(not has_column_privilege('service_role','public.actions','proposed_payload','SELECT'), 'service role cannot read action payloads through table grants');
select ok(not has_column_privilege('anon','public.actions','id','SELECT'), 'anonymous callers cannot read action IDs');
select ok(has_table_privilege('authenticated','public.actions','SELECT'), 'authenticated action reads retain their existing table grant');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='actions' and policyname='own_actions' and cmd='ALL'), 'authenticated action reads remain owner-scoped by the existing RLS policy');
select ok((select relrowsecurity from pg_class where relname='conversations' and relnamespace='public'::regnamespace), 'canonical conversations enable RLS');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='conversations' and policyname='deny_data_api_clients'), 'conversation Data API access has an explicit deny policy');
select ok(not has_table_privilege('authenticated','public.conversation_messages','SELECT,INSERT,UPDATE,DELETE'), 'authenticated callers have no direct message table access');
select ok(has_table_privilege('service_role','public.conversation_messages','SELECT,INSERT,UPDATE,DELETE'), 'trusted service boundary can operate on messages');

insert into public.conversations(id,user_id,originating_channel,originating_manager_code,current_manager_code,subject,gmail_thread_id)
values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','web_chat','personal','personal','Contract test',null);
insert into public.conversation_participants(conversation_id,user_id,kind,role)
values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','user','owner');
insert into public.conversation_messages(id,conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,body_text,body_sha256,deduplication_key,created_at)
values ('00000000-0000-4000-8000-000000001002','00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','inbound','user','web_chat','request','verified_user','test',repeat('a',64),'test-message-1',now());
insert into public.audit_events(id,user_id,actor_type,action_type,target_type,target_id,aal,correlation_id,result)
values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','user','create_ai14_contract_fixture','conversation','00000000-0000-4000-8000-000000001001','aal2','00000000-0000-4000-8000-000000001003','success')
on conflict(id) do nothing;
insert into public.audit_events(id,user_id,actor_type,action_type,target_type,target_id,aal,correlation_id,result)
values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','user','create_ai14_contract_fixture','conversation','00000000-0000-4000-8000-000000001001','aal2','00000000-0000-4000-8000-000000001003','success')
on conflict(id) do nothing;
select ok((select count(*)=1 from public.audit_events where id='00000000-0000-4000-8000-000000001001'), 'fixture audit retry preserves one immutable audit row');

select throws_ok(
  $$insert into public.conversation_messages(conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,body_text,body_sha256,deduplication_key) values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','inbound','user','web_chat','request','agent_generated','bad',repeat('b',64),'forged-authority')$$,
  '23514', 'message_authority_mismatch', 'transport identity controls message authority'
);
select throws_ok(
  $$insert into public.conversation_messages(conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,body_text,body_sha256,deduplication_key) values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','inbound','user','web_chat','request','verified_user','duplicate',repeat('c',64),'test-message-1')$$,
  '23505', 'duplicate key value violates unique constraint "conversation_messages_conversation_id_deduplication_key_key"', 'messages are idempotent by conversation and key'
);
select throws_ok(
  $$insert into public.conversation_messages(conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,body_text,body_sha256,deduplication_key) values ('00000000-0000-4000-8000-000000001099','00000000-0000-0000-0000-000000000101','inbound','user','web_chat','request','verified_user','orphan',repeat('d',64),'orphan-message')$$,
  '23503', 'insert or update on table "conversation_messages" violates foreign key constraint "conversation_messages_conversation_id_user_id_fkey"', 'messages require a conversation owned by the same user'
);
select throws_ok(
  $$update public.conversation_messages set body_text='mutated' where id='00000000-0000-4000-8000-000000001002'$$,
  'P0001', 'append_only_contract_history', 'conversation messages cannot be rewritten'
);

insert into public.conversation_handoffs(user_id,conversation_id,from_manager_code,to_manager_code,reason,idempotency_key)
values ('00000000-0000-0000-0000-000000000101','00000000-0000-4000-8000-000000001001','personal','career','contract test','test-handoff-1');
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select * from public.transition_ai14_contract_handoff(
  '00000000-0000-0000-0000-000000000101',
  (select id from public.conversation_handoffs where idempotency_key='test-handoff-1'),
  'accepted',true
);
select ok((select count(*)=1 from public.audit_events where action_type='transition_ai14_contract_handoff' and target_id=(select id::text from public.conversation_handoffs where idempotency_key='test-handoff-1')), 'accepted transition appends one audit event');
select ok((select actor_type='user' and aal='aal2' and redacted_before->>'status'='requested' and redacted_after->>'status'='accepted' from public.audit_events where action_type='transition_ai14_contract_handoff' and target_id=(select id::text from public.conversation_handoffs where idempotency_key='test-handoff-1')), 'transition audit preserves verified user and AAL2 context with status evidence');
select * from public.transition_ai14_contract_handoff(
  '00000000-0000-0000-0000-000000000101',
  (select id from public.conversation_handoffs where idempotency_key='test-handoff-1'),
  'accepted',true
);
select ok((select count(*)=2 from public.conversation_handoff_events where handoff_id=(select id from public.conversation_handoffs where idempotency_key='test-handoff-1')) and (select count(*)=1 from public.audit_events where action_type='transition_ai14_contract_handoff' and target_id=(select id::text from public.conversation_handoffs where idempotency_key='test-handoff-1')), 'repeated same-status transition does not duplicate history or audit');
select throws_ok(
  $$select * from public.transition_ai14_contract_handoff('00000000-0000-0000-0000-000000000101',(select id from public.conversation_handoffs where idempotency_key='test-handoff-1'),'requested',true)$$,
  'P0001', 'invalid_agent_contract_transition: conversation_handoffs.accepted -> requested', 'handoff state cannot move backwards'
);
select ok((select count(*)=2 from public.conversation_handoff_events where handoff_id=(select id from public.conversation_handoffs where idempotency_key='test-handoff-1')) and (select count(*)=1 from public.audit_events where action_type='transition_ai14_contract_handoff' and target_id=(select id::text from public.conversation_handoffs where idempotency_key='test-handoff-1')), 'invalid transition leaves handoff and audit history unchanged');
select throws_ok(
  $$select * from public.transition_ai14_contract_handoff('00000000-0000-0000-0000-000000000101',(select id from public.conversation_handoffs where idempotency_key='test-handoff-1'),'accepted',false)$$,
  'P0001', 'aal2_verification_required', 'transition RPC rejects missing verified AAL2 context'
);
select throws_ok(
  $$update public.audit_events set result='rewritten' where action_type='transition_ai14_contract_handoff' and target_id=(select id::text from public.conversation_handoffs where idempotency_key='test-handoff-1')$$,
  'P0001', 'audit_events_are_append_only', 'audit event updates are rejected'
);
select throws_ok(
  $$delete from public.audit_events where action_type='transition_ai14_contract_handoff' and target_id=(select id::text from public.conversation_handoffs where idempotency_key='test-handoff-1')$$,
  'P0001', 'audit_events_are_append_only', 'audit event deletes are rejected'
);
select ok((select current_manager_code='career' from public.conversations where id='00000000-0000-4000-8000-000000001001'), 'accepted handoff changes canonical conversation owner');
select ok((select count(*)=2 from public.conversation_handoff_events where handoff_id=(select id from public.conversation_handoffs where idempotency_key='test-handoff-1')), 'handoff history preserves requested and accepted events');

insert into public.execution_requests(user_id,conversation_id,source_message_id,interpreting_manager_code,authority,command_type,intent,target_type,scope,mechanism,required_capability,idempotency_key)
values ('00000000-0000-0000-0000-000000000101','00000000-0000-4000-8000-000000001001','00000000-0000-4000-8000-000000001002','personal','verified_user','test-command','test intent','reminder','one reminder','internal','reminder_write','test-execution-1');
update public.execution_requests set status='routed' where idempotency_key='test-execution-1';
update public.execution_requests set status='queued' where idempotency_key='test-execution-1';
update public.execution_requests set status='running' where idempotency_key='test-execution-1';
update public.execution_requests set status='succeeded' where idempotency_key='test-execution-1';
select ok((select status='succeeded' and completed_at is not null from public.execution_requests where idempotency_key='test-execution-1'), 'terminal execution status persists its completion timestamp');
select throws_ok(
  $$insert into public.execution_receipts(execution_request_id,user_id,kind,summary,error_code,correlation_id,idempotency_key) values ((select id from public.execution_requests where idempotency_key='test-execution-1'),'00000000-0000-0000-0000-000000000101','failed','failed test',null,gen_random_uuid(),'failed-receipt-1')$$,
  '23514', 'new row for relation "execution_receipts" violates check constraint "execution_receipts_check"', 'failed receipts require an error code'
);
select ok(not has_table_privilege('authenticated','public.execution_requests','SELECT,INSERT,UPDATE,DELETE'), 'execution requests remain behind authenticated server boundaries');

update public.execution_requests set request_fingerprint='sha256:' || repeat('a',64)
where idempotency_key='test-execution-1';
insert into public.execution_receipts(execution_request_id,user_id,kind,summary,correlation_id,idempotency_key,result)
select id,user_id,'succeeded','Synthetic receipt',correlation_id,idempotency_key,'{"kind":"succeeded"}'::jsonb
from public.execution_requests where idempotency_key='test-execution-1';
select is(public.lookup_canonical_action_execution('00000000-0000-0000-0000-000000000101',
  (select id from public.execution_requests where idempotency_key='test-execution-1'),
  'test-execution-1','sha256:' || repeat('a',64))->>'kind', 'replay', 'Identical request replays its receipt');
select is(public.lookup_canonical_action_execution('00000000-0000-0000-0000-000000000101',
  (select id from public.execution_requests where idempotency_key='test-execution-1'),
  'test-execution-1','sha256:' || repeat('b',64))->>'kind', 'conflict', 'Changed fingerprint conflicts before replay');

select is(public.complete_canonical_action_execution('00000000-0000-0000-0000-000000000101',
  (select id from public.execution_requests where idempotency_key='test-execution-1'),
  'test-execution-1','sha256:' || repeat('a',64),gen_random_uuid(),'{}'::jsonb)->>'kind',
  'replay', 'Completion retries return the stored receipt');
select is((select count(*) from public.execution_receipts where idempotency_key='test-execution-1'),
  1::bigint, 'Completion replay does not duplicate the receipt');

insert into public.execution_requests(user_id,conversation_id,source_message_id,interpreting_manager_code,authority,command_type,intent,target_type,scope,mechanism,required_capability,idempotency_key)
select user_id,conversation_id,source_message_id,interpreting_manager_code,authority,command_type,intent,target_type,scope,mechanism,required_capability,'test-completion-1'
from public.execution_requests where idempotency_key='test-execution-1';
update public.execution_requests set status='routed' where idempotency_key='test-completion-1';
update public.execution_requests set status='queued' where idempotency_key='test-completion-1';
select public.record_canonical_action_policy_decision(user_id,id,idempotency_key,
  'sha256:' || repeat('a',64), '{"decision":"allow","reason":"synthetic"}'::jsonb)
from public.execution_requests where idempotency_key='test-completion-1';
insert into public.actions(id,user_id,action_type,title,description,risk_class,authority,approval_required,approval_state,required_capability)
values ('00000000-0000-4000-8000-000000000085','00000000-0000-0000-0000-000000000101','synthetic','Example','Synthetic','low','verified_user',false,'not_required','task_write');
insert into public.execution_requests(user_id,conversation_id,source_message_id,interpreting_manager_code,authority,command_type,intent,target_type,scope,mechanism,required_capability,idempotency_key,action_id)
select user_id,conversation_id,source_message_id,interpreting_manager_code,authority,command_type,intent,target_type,scope,mechanism,required_capability,'test-mismatch','00000000-0000-4000-8000-000000000085'
from public.execution_requests where idempotency_key='test-execution-1';
update public.execution_requests set status='routed' where idempotency_key='test-mismatch';
update public.execution_requests set status='queued' where idempotency_key='test-mismatch';
select public.record_canonical_action_policy_decision(user_id,id,idempotency_key,
  'sha256:' || repeat('b',64), '{"decision":"allow","reason":"synthetic"}'::jsonb)
from public.execution_requests where idempotency_key='test-mismatch';
select is(public.claim_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint)->>'kind','conflict','Different action capability blocks a claim despite allow')
from public.execution_requests where idempotency_key='test-mismatch';
select ok(r.status='queued' and r.attempt_count=0 and r.claim_token is null and a.status='proposed','Mismatch leaves request and action untouched')
from public.execution_requests r join public.actions a on a.id=r.action_id where r.idempotency_key='test-mismatch';
-- A valid claim must not authorise a subsequently changed capability.
update public.actions set required_capability='reminder_write' where id='00000000-0000-4000-8000-000000000085';
select is(public.claim_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint)->>'kind','claimed','Matching capability permits the original claim')
from public.execution_requests where idempotency_key='test-mismatch';
update public.actions set required_capability='task_write' where id='00000000-0000-4000-8000-000000000085';
select is(public.complete_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint,claim_token,
  jsonb_build_object('contractVersion',1,'userId',user_id,'executionRequestId',id,
    'idempotencyKey',idempotency_key,'requestFingerprint',request_fingerprint,
    'policyDecision','allow','authority',authority,'channel',channel,'correlationId',correlation_id,
    'policyReason','synthetic','actionId',action_id,'kind','succeeded','attempt',attempt_count,
    'actionType',command_type,'summary','Synthetic completion'))->>'kind','conflict','Capability drift invalidates completion')
from public.execution_requests where idempotency_key='test-mismatch';
update public.actions set required_capability='reminder_write',approval_state='expired' where id='00000000-0000-4000-8000-000000000085';
select is(public.complete_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint,claim_token,
  jsonb_build_object('contractVersion',1,'userId',user_id,'executionRequestId',id,
    'idempotencyKey',idempotency_key,'requestFingerprint',request_fingerprint,
    'policyDecision','allow','authority',authority,'channel',channel,'correlationId',correlation_id,
    'policyReason','synthetic','actionId',action_id,'kind','succeeded','attempt',attempt_count,
    'actionType',command_type,'summary','Synthetic completion'))->>'kind','conflict','Expired approval invalidates completion')
from public.execution_requests where idempotency_key='test-mismatch';
select ok(r.status='running' and a.status='running' and not exists(
  select 1 from public.execution_receipts where idempotency_key='test-mismatch'),
  'Invalidated completion cannot advance either record or create a receipt')
from public.execution_requests r join public.actions a on a.id=r.action_id where r.idempotency_key='test-mismatch';

create temp table completion_claim as
select public.claim_canonical_action_execution(user_id,id,idempotency_key,
  'sha256:' || repeat('a',64)) as result
from public.execution_requests where idempotency_key='test-completion-1';
select is((select result->>'kind' from completion_claim), 'claimed', 'Synthetic request is claimed');
select throws_ok($query$
  select public.complete_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint,
    (select (result->>'claimToken')::uuid from completion_claim),
    jsonb_build_object('kind','succeeded','summary','Synthetic incomplete receipt'))
  from public.execution_requests where idempotency_key='test-completion-1'
$query$,'P0001','invalid_canonical_action_receipt','Missing identity and policy fields cannot complete execution');
select ok(status='running' and claim_token is not null and not exists(
  select 1 from public.execution_receipts where idempotency_key='test-completion-1'),
  'Invalid receipt leaves the original claim intact without a receipt')
from public.execution_requests where idempotency_key='test-completion-1';
create temp table completion_result as
select public.complete_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint,
  (select (result->>'claimToken')::uuid from completion_claim),
  jsonb_build_object('contractVersion',1,'userId',user_id,'executionRequestId',id,
    'idempotencyKey',idempotency_key,'requestFingerprint',request_fingerprint,
    'policyDecision','allow','authority',authority,'channel',channel,'correlationId',correlation_id,
    'policyReason','synthetic','actionId',action_id,'kind','succeeded','attempt',attempt_count,
    'actionType',command_type,'summary','Synthetic completion')) as result
from public.execution_requests where idempotency_key='test-completion-1';
select is((select result->>'kind' from completion_result), 'persisted', 'First completion persists');
select is((select status::text from public.execution_requests where idempotency_key='test-completion-1'),
  'succeeded', 'Completion advances the request');
select is((select count(*) from public.execution_receipts where idempotency_key='test-completion-1'),
  1::bigint, 'Completion writes one receipt');

select is((public.load_canonical_action_execution_request(id)->'executionRequest'->>'requiredCapability'),
  required_capability,'Loaded canonical request includes capability')
from public.execution_requests where idempotency_key='test-completion-1';
select is((select count(*) from jsonb_object_keys(public.load_canonical_action_execution_request(r.id)->'executionRequest')),
  31::bigint,'Strict request projection includes all fields without internal claim or policy data')
from public.execution_requests r where idempotency_key='test-completion-1';
select * from finish();
rollback;
