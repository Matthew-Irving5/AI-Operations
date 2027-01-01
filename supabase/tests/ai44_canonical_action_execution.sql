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
  'approved','reminder_write',array['execute','write'],'ai85-request','{"operation":"google_task_create","idempotencyKey":"ai85-request","resourceId":"list","before":null,"after":{"title":"Test"},"providerObjectId":null}'
from public.managers where code='personal';
insert into public.approvals(id,user_id,action_id,decision,payload_hash,expires_at,decided_at)
select '00000000-0000-4000-8000-000000001004',user_id,id,'approved',
  encode(sha256(convert_to(proposed_payload::text,'UTF8')),'hex'),now()+interval '1 hour',now()
from public.actions where idempotency_key='ai85-request';
create function pg_temp.enqueue(payload jsonb default '{"operation":"google_task_create","idempotencyKey":"ai85-request","resourceId":"list","before":null,"after":{"title":"Test"},"providerObjectId":null}',owner_id uuid default '00000000-0000-0000-0000-000000000101')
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
-- Exercise a supported internal adapter separately from the ordinary Google task.
savepoint worker_scope;
select set_config('ai145.device',gen_random_uuid()::text,true);
insert into public.worker_devices(id,user_id,label,public_key_b64,paired_at,state)
 values(current_setting('ai145.device')::uuid,'00000000-0000-0000-0000-000000000101','Synthetic','ai145-scope',now(),'online');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000101","aal":"aal2"}',true);
insert into public.mfa_reauthentication_events(user_id,method)
 values('00000000-0000-0000-0000-000000000101','totp');
update public.actions set action_type='local_worker_manifest_mutation',risk_class='critical',
 manager_id=(select id from public.managers where code='digital_estate'),required_capability='windows_worker_mutation',
 required_permissions=array['execute'],proposed_payload=jsonb_build_object('deviceId',current_setting('ai145.device'),
 'planId',gen_random_uuid(),'actions',jsonb_build_array(jsonb_build_object('action','purge_quarantine',
 'quarantine_manifest_id',gen_random_uuid(),'precondition',jsonb_build_object('sha256',repeat('a',64),'modified_at_ns','1'))))
 where idempotency_key='ai85-request';
update public.approvals a set payload_hash=encode(sha256(convert_to(x.proposed_payload::text,'UTF8')),'hex')
 from public.actions x where a.action_id=x.id and x.idempotency_key='ai85-request';
select set_config('ai145.request',pg_temp.enqueue(proposed_payload)::text,true)
 from public.actions where idempotency_key='ai85-request';
set local role service_role;
select is(public.worker_manifest_authority('00000000-0000-0000-0000-000000000101',current_setting('ai145.request')::uuid,
 current_setting('ai145.device')::uuid)#>>'{approvals,decision}','approved','Service checks worker approval without table access');
select is(public.worker_manifest_authority('00000000-0000-0000-0000-000000000101',current_setting('ai145.request')::uuid,
 gen_random_uuid()),null::jsonb,'Worker authority cannot cross devices');
reset role;
rollback to worker_scope;
savepoint reversible;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000101","aal":"aal2"}',true);
insert into public.mfa_reauthentication_events(user_id,method)
 values('00000000-0000-0000-0000-000000000101','totp');
update public.actions set action_type='review_prompt_promotion',risk_class='high',
  manager_id=(select id from public.managers where code='systems'),required_capability='prompt_model_config'
  where idempotency_key='ai85-request';
select pg_temp.enqueue();
create function pg_temp.start_action(k text) returns text language plpgsql as $$
declare r public.execution_requests;
begin
 select * into strict r from public.execution_requests where idempotency_key=k;
 perform public.record_canonical_action_policy_decision(r.user_id,r.id,k,'sha256:'||repeat('b',64),
   '{"decision":"allow","reason":"authorised","freshWebAal2Required":true}');
 return public.claim_canonical_action_execution(r.user_id,r.id,k,'sha256:'||repeat('b',64))->>'kind';
end $$;
create function pg_temp.end_action(k text, outcome text, extra jsonb) returns text language sql as $$
 select public.complete_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint,claim_token,
   jsonb_build_object('contractVersion',1,'userId',user_id,'executionRequestId',id,
     'idempotencyKey',idempotency_key,'requestFingerprint',request_fingerprint,
     'policyDecision','allow','authority',authority,'channel',channel,'correlationId',correlation_id,
     'policyReason','authorised','actionId',action_id,'kind',outcome,'attempt',attempt_count,
     'actionType',command_type,'summary','Synthetic result')||extra)->>'kind'
 from public.execution_requests where idempotency_key=k
$$;
select is(pg_temp.start_action('ai85-request'),'claimed','Original operation claimed');
select is(pg_temp.end_action('ai85-request','succeeded','{"reversalToken":"synthetic"}'),'persisted','Original effect confirmed');
select set_config('ai96.original',(select id::text from public.execution_receipts where idempotency_key='ai85-request'),true);
set local role authenticated;
select is(public.request_canonical_action_reversal(current_setting('ai96.original')::uuid,'ai96-undo')->>'replayed','false','First undo');
select is(public.request_canonical_action_reversal(current_setting('ai96.original')::uuid,'ai96-undo')->>'replayed','true','Duplicate undo');
reset role;
select is(pg_temp.start_action('ai96-undo'),'claimed','One reversal claim');
savepoint before_outcome;
select is(pg_temp.end_action('ai96-undo','partially_succeeded',jsonb_build_object(
 'reversesReceiptId',current_setting('ai96.original'),'errorCode','partial')),'persisted','Partial receipt persisted');
select is((select status::text from public.actions where idempotency_key='ai85-request'),'reversible','Partial reversal leaves original effect intact');
select is((select kind from public.execution_receipts where idempotency_key='ai85-request'),'succeeded','Original receipt unchanged');
rollback to before_outcome;
select is(pg_temp.end_action('ai96-undo','reversed',jsonb_build_object(
 'reversesReceiptId',current_setting('ai96.original'))),'persisted','Confirmed reversal persists separately');
select is((select status::text from public.actions where idempotency_key='ai85-request'),'reversed','Only confirmed undo changes effect');
rollback to reversible;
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
savepoint cancel_queued;
select set_config('ai96.request',(select id::text from public.execution_requests where idempotency_key='ai85-request'),true);
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000101","aal":"aal1"}',true);
set local role authenticated;
select throws_ok($$select public.cancel_queued_action(current_setting('ai96.request')::uuid)$$,
 'P0001','aal2_verification_required','AAL1 cannot cancel');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000101","aal":"aal2"}',true);
select is(public.cancel_queued_action(current_setting('ai96.request')::uuid),
 public.cancel_queued_action(current_setting('ai96.request')::uuid),'Repeat cancellation returns same receipt');
reset role;
select is((select count(*) from public.execution_receipts where execution_request_id=current_setting('ai96.request')::uuid
  and kind='cancelled'),1::bigint,'Single cancellation receipt');
select is((select public.claim_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint)->>'kind'
 from public.execution_requests where idempotency_key='ai85-request'),'conflict','Cancelled operation cannot dispatch');
select ok(r.status='cancelled' and r.attempt_count=0 and a.status='cancelled','No side effect')
from public.execution_requests r join public.actions a on a.id=r.action_id where r.idempotency_key='ai85-request';
rollback to cancel_queued;
update public.approvals set expires_at=now() where id='00000000-0000-4000-8000-000000001004';
select throws_ok($$select public.claim_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint)
  from public.execution_requests where idempotency_key='ai85-request'$$,
  'P0001','action_approval_invalid','Expired queued approval cannot be claimed');
select ok(r.status='queued' and r.attempt_count=0 and a.status='queued','Denied claim leaves both states intact')
from public.execution_requests r join public.actions a on a.id=r.action_id where r.idempotency_key='ai85-request';
update public.approvals set expires_at=now()+interval '1 hour' where id='00000000-0000-4000-8000-000000001004';
select is(public.claim_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint)->>'kind','claimed','Current approval permits claim')
from public.execution_requests where idempotency_key='ai85-request';
set local role service_role;
select ok(public.planner_approval_expiry(user_id,id)>now(),'Service can verify approval on a claimed request')
 from public.execution_requests where idempotency_key='ai85-request';
select is(public.planner_approval_expiry(gen_random_uuid(),id),null::timestamptz,'Wrong owner sees no approval')
 from public.execution_requests where idempotency_key='ai85-request';
reset role;
savepoint planner_evidence;
create function pg_temp.evidence(outcome text,provider text) returns uuid language sql as $$
 select public.record_planner_evidence(user_id,id,claim_token,outcome,provider)
 from public.execution_requests where idempotency_key='ai85-request'
$$;
select throws_ok($$select public.record_planner_evidence(user_id,id,gen_random_uuid(),'succeeded','abc')
 from public.execution_requests where idempotency_key='ai85-request'$$,'P0001','planner_evidence_invalid','Foreign claim rejected');
select throws_ok($$select pg_temp.evidence('succeeded',null)$$,'P0001','planner_evidence_invalid','Missing provider ID');
select is(pg_temp.evidence('succeeded','abc'),pg_temp.evidence('succeeded','abc'),'Identical evidence replay');
select throws_ok($$select pg_temp.evidence('succeeded','other')$$,'P0001','planner_evidence_conflict','Cannot replace provider ID');
select is((select count(*) from planner_private.provider_evidence where provider_id='abc' and after_state->>'title'='Test'),1::bigint,'One confirmed snapshot');
select ok(not has_schema_privilege('authenticated','planner_private','usage'),'Private evidence inaccessible');
select is(public.complete_canonical_action_execution(user_id,id,idempotency_key,request_fingerprint,claim_token,
 jsonb_build_object('contractVersion',1,'userId',user_id,'executionRequestId',id,
 'idempotencyKey',idempotency_key,'requestFingerprint',request_fingerprint,'policyDecision','allow',
 'authority',authority,'channel',channel,'correlationId',correlation_id,'policyReason','authorised',
 'actionId',action_id,'kind','succeeded','attempt',attempt_count,'actionType',command_type,
 'summary','Synthetic','resultReference',pg_temp.evidence('succeeded','abc')))->>'kind','persisted','Canonical receipt links readback')
 from public.execution_requests where idempotency_key='ai85-request';
select is(public.planner_inverse_snapshot(user_id,id),jsonb_build_object('operation','google_task_delete',
 'resourceId','list','providerObjectId','abc','before',jsonb_build_object('title','Test'),'after',null,
 'reversesReceiptId',id),'Inverse is bound to the exact verified object and receipt')
 from public.execution_receipts where idempotency_key='ai85-request';
select is(public.planner_inverse_snapshot(gen_random_uuid(),id),null::jsonb,'Other owner cannot see reversal')
 from public.execution_receipts where idempotency_key='ai85-request';
rollback to planner_evidence;
savepoint after_dispatch;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000101","aal":"aal2"}',true);
select throws_ok($$select public.cancel_queued_action(id) from public.execution_requests where idempotency_key='ai85-request'$$,
 'P0001','action_not_cancellable','Cannot cancel an already claimed operation');
rollback to after_dispatch;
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
