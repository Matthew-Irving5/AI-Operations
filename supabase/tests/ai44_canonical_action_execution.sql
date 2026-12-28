begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
insert into public.conversations(id,user_id,originating_channel,originating_manager_code,current_manager_code,subject,gmail_thread_id)
values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','web_chat','personal','personal','Contract test',null);
insert into public.conversation_participants(conversation_id,user_id,kind,role)
values ('00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','user','owner');
insert into public.conversation_messages(id,conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,body_text,body_sha256,deduplication_key,created_at)
values ('00000000-0000-4000-8000-000000001002','00000000-0000-4000-8000-000000001001','00000000-0000-0000-0000-000000000101','inbound','user','web_chat','request','verified_user','test',repeat('a',64),'test-message-1',now());
insert into public.actions(id,user_id,action_type,title,description,risk_class,status,manager_id,
  conversation_id,source_message_id,approval_state,required_capability,required_permissions,idempotency_key,proposed_payload)
select '00000000-0000-4000-8000-000000001003','00000000-0000-0000-0000-000000000101',
  'google_task_create','Synthetic task','Fixture','low','approved',id,
  '00000000-0000-4000-8000-000000001001','00000000-0000-4000-8000-000000001002',
  'approved','reminder_write',array['execute','write'],'ai85-request','{"title":"Test"}'
from public.managers where code='personal';
insert into public.approvals(id,user_id,action_id,decision,payload_hash,expires_at,decided_at)
select '00000000-0000-4000-8000-000000001004',user_id,id,'approved',
  encode(sha256(convert_to(proposed_payload::text,'UTF8')),'hex'),now()+interval '1 hour',now()
from public.actions where idempotency_key='ai85-request';
create function pg_temp.enqueue(payload jsonb default '{"title":"Test"}',owner_id uuid default '00000000-0000-0000-0000-000000000101')
returns uuid language sql as $$
  select public.queue_approved_action(owner_id,'00000000-0000-4000-8000-000000001003',
    '00000000-0000-4000-8000-000000001004','ai85-request',payload)
$$;
select throws_ok($$select pg_temp.enqueue(owner_id=>gen_random_uuid())$$,'P0001','action_request_conflict','Wrong owner');
update public.approvals set expires_at=now() where id='00000000-0000-4000-8000-000000001004';
select throws_ok('select pg_temp.enqueue()','P0001','action_approval_invalid','Expired approval');
update public.approvals set expires_at=now()+interval '1 hour',decision='rejected' where id='00000000-0000-4000-8000-000000001004';
select throws_ok('select pg_temp.enqueue()','P0001','action_approval_invalid','Rejected approval');
update public.approvals set decision='approved' where id='00000000-0000-4000-8000-000000001004';
update public.actions set required_capability='calendar_write' where idempotency_key='ai85-request';
select throws_ok('select pg_temp.enqueue()','P0001','action_authority_denied','Capability mismatch');
update public.actions set required_capability='reminder_write' where idempotency_key='ai85-request';
savepoint before_cancel;
update public.actions set status='cancelled' where idempotency_key='ai85-request';
select throws_ok('select pg_temp.enqueue()','P0001','action_approval_invalid','Cancelled action');
rollback to before_cancel;
savepoint before_expire;
update public.actions set status='expired' where idempotency_key='ai85-request';
select throws_ok('select pg_temp.enqueue()','P0001','action_approval_invalid','Expired action');
rollback to before_expire;
create function pg_temp.reject_queue() returns trigger language plpgsql as $$
begin raise exception 'synthetic_queue_failure'; end $$;
create trigger reject_queue before update on public.actions for each row execute function pg_temp.reject_queue();
select throws_ok('select pg_temp.enqueue()','P0001','synthetic_queue_failure','Second write failure');
select is((select count(*) from public.execution_requests where idempotency_key='ai85-request'),0::bigint,'Earlier insert rolled back');
drop trigger reject_queue on public.actions;
set local role service_role;
select lives_ok('select pg_temp.enqueue()','Service queues approved request');
reset role;
select is(pg_temp.enqueue(),(select id from public.execution_requests where idempotency_key='ai85-request'),'Same key returns persisted identity');
select throws_ok($$select pg_temp.enqueue('{}')$$,'P0001','action_request_conflict','Changed payload rejected');
select ok(r.status='queued' and a.status='queued' and r.attempt_count=0 and r.correlation_id=a.correlation_id
  and r.policy_decision is null and not exists(select 1 from public.execution_receipts where execution_request_id=r.id),
  'One correlated request, no attempt or premature success')
from public.execution_requests r join public.actions a on a.id=r.action_id where r.idempotency_key='ai85-request';
select public.record_canonical_action_policy_decision(user_id,id,idempotency_key,
  'sha256:'||repeat('a',64),'{"decision":"allow","reason":"authorised"}')
from public.execution_requests where idempotency_key='ai85-request';
update public.approvals set expires_at=now() where id='00000000-0000-4000-8000-000000001004';
select throws_ok($$select public.claim_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint)
  from public.execution_requests where idempotency_key='ai85-request'$$,
  'P0001','action_approval_invalid','Expired queued approval cannot be claimed');
select ok(r.status='queued' and r.attempt_count=0 and a.status='queued','Denied claim leaves both states intact')
from public.execution_requests r join public.actions a on a.id=r.action_id where r.idempotency_key='ai85-request';
update public.approvals set expires_at=now()+interval '1 hour' where id='00000000-0000-4000-8000-000000001004';
select is(public.claim_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint)->>'kind','claimed','Current approval permits claim')
from public.execution_requests where idempotency_key='ai85-request';
update public.approvals set expires_at=now() where id='00000000-0000-4000-8000-000000001004';
select throws_ok($query$
 select public.complete_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint,claim_token,
   jsonb_build_object('contractVersion',1,'userId',user_id,'executionRequestId',id,
     'idempotencyKey',idempotency_key,'requestFingerprint',request_fingerprint,
     'policyDecision','allow','authority',authority,'channel',channel,'correlationId',correlation_id,
     'policyReason','authorised','actionId',action_id,'kind','succeeded','attempt',attempt_count,
     'actionType',command_type,'summary','Synthetic completion'))
 from public.execution_requests where idempotency_key='ai85-request'
$query$,'P0001','action_approval_invalid','Approval expired after claim cannot mark success');
select is((select count(*) from public.execution_receipts where idempotency_key='ai85-request'),0::bigint,'Provisional receipt rolled back');
select * from finish();
rollback;
