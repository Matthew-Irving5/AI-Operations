begin;
select no_plan();

create temporary table ai74_owner(id uuid primary key) on commit drop;
do $$
declare v_email text; v_id uuid;
begin
  select (regexp_match(pg_get_constraintdef(oid), $p$'([^']+)'$p$))[1]
    into v_email from pg_constraint
    where conrelid='public.app_users'::regclass and conname='app_users_email_check';
  select id into v_id from public.app_users where lower(email)=lower(v_email);
  if v_id is null then
    v_id := '00000000-0000-4000-8000-000000007401';
    insert into auth.users(id) values(v_id);
    insert into public.app_users(id,email,is_allowed) values(v_id,v_email,true);
  end if;
  insert into ai74_owner values(v_id);
end $$;

-- The seed keeps managers disabled until onboarding. Enable only inside this
-- rolled-back fixture to exercise the real delegation authorization boundary.
update public.managers set enabled=true where code in ('personal','travel','health');

insert into public.workflow_runs(
  id,user_id,workflow_definition_id,status,trigger,correlation_id,idempotency_key
)
select '00000000-0000-4000-8000-000000007402',(select id from ai74_owner),
  d.id,'running','on_demand','00000000-0000-4000-8000-000000007403','ai74-root'
from public.workflow_definitions d join public.managers m on m.id=d.manager_id
where m.code='travel' and d.code='travel-on-demand-plan';

create function pg_temp.ai74_request(
  p_id uuid,p_source uuid,p_from text,p_to text,p_workflow text,p_key text
) returns jsonb language sql as $$
  select jsonb_build_object(
    'contractVersion',1,'id',p_id,'userId',(select id from ai74_owner),
    'status','requested','sourceRunId',p_source,'sourceMessageId',null,
    'sourceManagerCode',p_from,'destinationManagerCode',p_to,
    'destinationWorkflowCode',p_workflow,'objective','Synthetic bounded delegation',
    'requiredOutputContract','{"type":"object"}'::jsonb,'contextEvidenceIds','[]'::jsonb,
    'priority',2,'correlationId','00000000-0000-4000-8000-000000007403',
    'idempotencyKey',p_key
  )
$$;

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
  'approved','reminder_write',array['execute','write'],'ai85-request','{"operation":"google_task_create","timezone":"Europe/London","requestId":"00000000-0000-4000-8000-000000007404","idempotencyKey":"ai85-request","resourceId":"list","before":null,"after":{"title":"Test","completed":false,"dueAt":null},"providerObjectId":null}'
from public.managers where code='personal';
insert into public.approvals(id,user_id,action_id,decision,payload_hash,expires_at,decided_at)
select '00000000-0000-4000-8000-000000001004',user_id,id,'approved',
  encode(sha256(convert_to(proposed_payload::text,'UTF8')),'hex'),now()+interval '1 hour',now()
from public.actions where idempotency_key='ai85-request';
create function pg_temp.enqueue(payload jsonb default '{"operation":"google_task_create","timezone":"Europe/London","requestId":"00000000-0000-4000-8000-000000007404","idempotencyKey":"ai85-request","resourceId":"list","before":null,"after":{"title":"Test","completed":false,"dueAt":null},"providerObjectId":null}',owner_id uuid default '00000000-0000-0000-0000-000000000101')
returns uuid language sql as $$
  select public.queue_approved_action(owner_id,'00000000-0000-4000-8000-000000001003',
    '00000000-0000-4000-8000-000000001004','ai85-request',payload)
$$;

select set_config('ai118.child',(public.create_inter_agent_request_run(
 pg_temp.ai74_request('00000000-0000-4000-8000-000000007404','00000000-0000-4000-8000-000000007402',
 'travel','personal','personal-on-demand-plan','ai118-request')||
 jsonb_build_object('requiredOutputContract',jsonb_build_object('kind','planner_schedule_v1','constraints',proposed_payload)),
 1,array['travel','personal'],'00000000-0000-4000-8000-000000007402')->>'destinationRunId'),true)
 from public.actions where idempotency_key='ai85-request';
update public.workflow_runs set status='running' where id=current_setting('ai118.child')::uuid;
insert into public.reports(user_id,run_id,report_type,title,summary,markdown)
 values((select id from ai74_owner),current_setting('ai118.child')::uuid,'synthetic','Proposal','Unverified','Fixture');
update public.workflow_runs set status='succeeded' where id=current_setting('ai118.child')::uuid;
select is((select count(*) from public.inter_agent_replies where request_id='00000000-0000-4000-8000-000000007404'),0::bigint,'Report alone cannot confirm a write');
update public.actions set run_id=current_setting('ai118.child')::uuid,correlation_id='00000000-0000-4000-8000-000000007403'
 where idempotency_key='ai85-request';
savepoint bad_contract;
update public.actions set correlation_id=gen_random_uuid() where idempotency_key='ai85-request';
select throws_ok('select pg_temp.enqueue()','P0001','planner_handoff_mismatch','Correlation drift prevents scheduling');
rollback to bad_contract;
select is(pg_temp.enqueue(),pg_temp.enqueue(),'Duplicate scheduling reuses the request');
create function pg_temp.start_action(k text) returns text language plpgsql as $$
declare r public.execution_requests;
begin
 select * into strict r from public.execution_requests where idempotency_key=k;
 perform public.record_canonical_action_policy_decision(r.user_id,r.id,k,'sha256:'||repeat('b',64),
   '{"decision":"allow","reason":"authorised","freshWebAal2Required":false}');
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

select is(pg_temp.start_action('ai85-request'),'claimed','One scheduling claim');
savepoint outcome;
select is(pg_temp.end_action('ai85-request','waiting_for_dependency','{"errorCode":"adapter_outcome_unknown"}'),'persisted','Outage persisted');
select is((select output->>'status' from public.inter_agent_replies where request_id='00000000-0000-4000-8000-000000007404'),'reconciliation_required','No phantom success');
select is((select count(*) from public.attention_items where deduplication_key='inter-agent-request:00000000-0000-4000-8000-000000007404'),1::bigint,'One attention item');
rollback to outcome;
select is(pg_temp.end_action('ai85-request','succeeded',jsonb_build_object('resultReference',
 public.record_planner_evidence(user_id,id,claim_token,'succeeded','google-test'))),'persisted','Verified receipt persisted')
 from public.execution_requests where idempotency_key='ai85-request';
select is((select output->>'providerId' from public.inter_agent_replies where request_id='00000000-0000-4000-8000-000000007404'),'google-test','Exact confirmed Google ID returned');
select is((select status::text from public.workflow_runs where id='00000000-0000-4000-8000-000000007402'),'queued','Initiating specialist resumed');
select is((select count(*) from public.inter_agent_replies where request_id='00000000-0000-4000-8000-000000007404'
 and output->>'correlationId'='00000000-0000-4000-8000-000000007403' and output->>'status'='succeeded'),1::bigint,'One correlated reply');
select is((select payload#>>'{request,delegationResults,0,reply,providerId}' from public.job_queue
 where run_id='00000000-0000-4000-8000-000000007402' and job_type='workflow_execute' order by created_at desc limit 1),'google-test','Resume job carries provider truth');
select * from finish();
rollback;
