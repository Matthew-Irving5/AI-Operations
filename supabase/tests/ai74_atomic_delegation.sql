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
where m.code='personal' and d.code='personal-on-demand-plan';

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

select throws_ok($$select public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007421',
    '00000000-0000-4000-8000-000000007402','personal','travel','travel-on-demand-plan','ai74-wrong-correlation')
    || jsonb_build_object('correlationId','00000000-0000-4000-8000-000000007422'),
  1,array['personal','travel'],'00000000-0000-4000-8000-000000007402'
)$$,'P0001','inter_agent_correlation_mismatch','delegation cannot replace the source correlation');
select is((select count(*)::integer from public.inter_agent_requests
  where idempotency_key='ai74-wrong-correlation'),0,'correlation rejection leaves no request');
-- Fail after the request and child run inserts to prove the whole operation rolls back.
create function pg_temp.ai74_fail_queue() returns trigger language plpgsql as $$
begin
  if new.deduplication_key='inter-agent-request:00000000-0000-4000-8000-000000007410' then
    raise exception 'synthetic_queue_failure';
  end if;
  return new;
end $$;
create trigger ai74_fail_queue before insert on public.job_queue
for each row execute function pg_temp.ai74_fail_queue();
select throws_ok($$select public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007410',
    '00000000-0000-4000-8000-000000007402','personal','travel','travel-on-demand-plan','ai74-failed'),
  1,array['personal','travel'], '00000000-0000-4000-8000-000000007402'
)$$,'P0001','synthetic_queue_failure','queue failure aborts delegation');
select ok(not exists(select 1 from public.inter_agent_requests where idempotency_key='ai74-failed')
  and not exists(select 1 from public.workflow_runs
    where idempotency_key='inter-agent-request:00000000-0000-4000-8000-000000007410')
  and (select status='running' from public.workflow_runs
    where id='00000000-0000-4000-8000-000000007402'),
  'failed queue insertion leaves no request, child or source state change');
drop trigger ai74_fail_queue on public.job_queue;
create temporary table ai74_results(kind text primary key, result jsonb not null) on commit drop;
insert into ai74_results
select 'first', public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007404',
    '00000000-0000-4000-8000-000000007402','personal','travel','travel-on-demand-plan','ai74-first'),
  1,array['personal','travel'], '00000000-0000-4000-8000-000000007402'
);
select is((select result->>'duplicate' from ai74_results where kind='first'),'false',
  'first delegation creates a child');
select is((select count(*)::integer from public.inter_agent_requests where idempotency_key='ai74-first'),1,
  'one request is persisted');
select is((select count(*)::integer from public.job_queue
  where deduplication_key='inter-agent-request:00000000-0000-4000-8000-000000007404'),1,
  'one child queue job is persisted');
select ok((select r.cost_root_run_id='00000000-0000-4000-8000-000000007402'
  and r.correlation_id='00000000-0000-4000-8000-000000007403'
  from public.workflow_runs r where r.id=(select (result->>'destinationRunId')::uuid from ai74_results where kind='first')),
  'child inherits the source budget root and correlation');

insert into ai74_results
select 'retry',public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007405',
    '00000000-0000-4000-8000-000000007402','personal','travel','travel-on-demand-plan','ai74-first'),
  1,array['personal','travel'], '00000000-0000-4000-8000-000000007402'
);
select ok((select a.result->>'requestId'=b.result->>'requestId'
  and a.result->>'destinationRunId'=b.result->>'destinationRunId'
  and b.result->>'duplicate'='true'
  from ai74_results a cross join ai74_results b where a.kind='first' and b.kind='retry'),
  'retry with a new request ID returns the original request and child');
select is((select count(*)::integer from public.workflow_runs
  where idempotency_key in ('inter-agent-request:00000000-0000-4000-8000-000000007404',
    'inter-agent-request:00000000-0000-4000-8000-000000007405')),1,
  'retry creates no second child');
select is((select count(*)::integer from public.job_queue where deduplication_key in (
  'inter-agent-request:00000000-0000-4000-8000-000000007404',
  'inter-agent-request:00000000-0000-4000-8000-000000007405')),1,
  'retry creates no second queue job');
select throws_ok($$select public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007406',
    '00000000-0000-4000-8000-000000007402','personal','health','health-running-block','ai74-first'),
  1,array['personal','health'], '00000000-0000-4000-8000-000000007402')$$,
  'P0001','inter_agent_idempotency_conflict','contradictory replay is rejected');

update public.workflow_runs set status='running'
where id=(select (result->>'destinationRunId')::uuid from ai74_results where kind='first');
select throws_ok($$select public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007411',
    '00000000-0000-4000-8000-000000007402','travel','health','health-running-block','ai74-wrong-manager'),
  1,array['travel','health'],'00000000-0000-4000-8000-000000007402'
)$$,'P0001','inter_agent_source_manager_mismatch','a source cannot impersonate another manager');
select throws_ok($$select public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007412',
    '00000000-0000-4000-8000-000000007402','personal','health','health-running-block','ai74-depth'),
  5,array['personal','travel','finance','career','systems','health'],
  '00000000-0000-4000-8000-000000007402'
)$$,'P0001','inter_agent_request_contract_invalid','a fifth delegation edge is rejected');
update public.manager_capabilities set enabled=false
where capability_code='inter_agent_requests'
  and manager_id=(select id from public.managers where code='health');
select throws_ok($$select public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007413',
    (select (result->>'destinationRunId')::uuid from ai74_results where kind='first'),
    'travel','health','health-running-block','ai74-no-capability'),
  2,array['personal','travel','health'],'00000000-0000-4000-8000-000000007402'
)$$,'P0001','inter_agent_capability_missing','disabled destination capability rejects delegation');
update public.manager_capabilities set enabled=true
where capability_code='inter_agent_requests'
  and manager_id=(select id from public.managers where code='health');
select ok(not exists(select 1 from public.inter_agent_requests
  where idempotency_key in ('ai74-wrong-manager','ai74-depth','ai74-no-capability')),
  'invalid manager, depth and capability leave no requests');
select throws_ok($$select public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007407',
    (select (result->>'destinationRunId')::uuid from ai74_results where kind='first'),
    'travel','health','health-running-block','ai74-wrong-root'),
  2,array['personal','travel','health'],
  (select (result->>'destinationRunId')::uuid from ai74_results where kind='first'))$$,
  'P0001','inter_agent_cost_root_mismatch','a child cannot replace the original budget root');

insert into ai74_results
select 'grandchild',public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007408',
    (select (result->>'destinationRunId')::uuid from ai74_results where kind='first'),
    'travel','health','health-running-block','ai74-second'),
  2,array['personal','travel','health'], '00000000-0000-4000-8000-000000007402'
);
select ok((select r.cost_root_run_id='00000000-0000-4000-8000-000000007402'
  and r.correlation_id='00000000-0000-4000-8000-000000007403'
  from public.workflow_runs r where r.id=(select (result->>'destinationRunId')::uuid
    from ai74_results where kind='grandchild')),
  'grandchild inherits the original root and correlation');
select is((select count(*)::integer from public.inter_agent_requests
  where idempotency_key='ai74-wrong-root'),0,'rejected root leaves no request');

-- A synthetic current price is inserted within this transaction only.
insert into public.model_pricing(
  id,model_id,effective_from,input_per_million,cached_input_per_million,
  output_per_million,source_url,verified_at
)
select '00000000-0000-4000-8000-000000007409',id,now()-interval '1 minute',
  1,1,1,'https://developers.openai.com/api/docs/models/compare',now()
from public.ai_model_catalog where model_id='gpt-5.6-luna';
insert into public.on_demand_budgets(
  user_id,run_id,manager_code,hard_cap,model_ceiling,expires_at
)
values ((select id from ai74_owner),'00000000-0000-4000-8000-000000007402',
  'personal',0.25,'gpt-5.6-luna',now()+interval '1 hour');
create temporary table ai74_call(id uuid) on commit drop;
insert into ai74_call
select public.reserve_instrumented_ai_call(
  (select id from ai74_owner),
  (select (result->>'destinationRunId')::uuid from ai74_results where kind='grandchild'),
  (select id from public.ai_model_catalog where model_id='gpt-5.6-luna'),
  (select id from public.prompt_versions order by id limit 1),
  0.10,'ai74:grandchild:call','{}'::jsonb,'00000000-0000-4000-8000-000000007409'
);
select ok((select a.run_id=(select (result->>'destinationRunId')::uuid
  from ai74_results where kind='grandchild') from public.ai_calls a join ai74_call c on c.id=a.id),
  'AI call remains attributed to the executing grandchild');
select is((select reserved_amount from public.on_demand_budgets
  where run_id='00000000-0000-4000-8000-000000007402'),0.10::numeric,
  'reservation consumes the original root budget');
select throws_ok($$select public.reserve_instrumented_ai_call(
  (select id from ai74_owner),
  (select (result->>'destinationRunId')::uuid from ai74_results where kind='grandchild'),
  (select id from public.ai_model_catalog where model_id='gpt-5.6-luna'),
  (select id from public.prompt_versions order by id limit 1),
  0.20,'ai74:grandchild:over-cap','{}'::jsonb,'00000000-0000-4000-8000-000000007409'
)$$,'P0001','on_demand_hard_cap_exceeded','grandchild cannot exceed the root hard cap');


-- Completing a failed specialist run writes one reply and attention item,
-- and resumes the waiting source once after its previous job has settled.
update public.job_queue set status='succeeded'
where run_id=(select (result->>'destinationRunId')::uuid from ai74_results where kind='first');
update public.workflow_runs set status='failed',error_code='synthetic_failure'
where id=(select (result->>'destinationRunId')::uuid from ai74_results where kind='grandchild');
select is((select status::text from public.inter_agent_requests
  where id=(select (result->>'requestId')::uuid from ai74_results where kind='grandchild')),
  'failed','failed child settles its request');
select is((select count(*)::integer from public.inter_agent_replies
  where request_id=(select (result->>'requestId')::uuid from ai74_results where kind='grandchild')),
  1,'failure records one reply');
select ok((select r.correlation_id='00000000-0000-4000-8000-000000007403'
  and a.correlation_id=r.correlation_id from public.inter_agent_replies r
  join public.inter_agent_requests a on a.id=r.request_id
  where a.id=(select (result->>'requestId')::uuid from ai74_results where kind='grandchild')),
  'failure reply retains the source correlation');
select is((select count(*)::integer from public.attention_items
  where deduplication_key='inter-agent-request:' ||
    (select result->>'requestId' from ai74_results where kind='grandchild')),
  1,'failure creates one recoverable attention item');
select is((select status::text from public.workflow_runs
  where id=(select (result->>'destinationRunId')::uuid from ai74_results where kind='first')),
  'queued','failed specialist resumes the waiting source');
select is((select count(*)::integer from public.job_queue
  where deduplication_key like 'inter-agent-resume:%:' ||
    (select result->>'requestId' from ai74_results where kind='grandchild')),
  1,'source receives one correlated resume job');
select is(public.resume_inter_agent_source_run(
  (select (result->>'destinationRunId')::uuid from ai74_results where kind='first')),
  null::uuid,'repeated resume is a no-op');
select is((public.complete_inter_agent_request(
  (select (result->>'requestId')::uuid from ai74_results where kind='grandchild'),
  jsonb_build_object(
    'contractVersion',1,'id','00000000-0000-4000-8000-000000007414',
    'userId',(select id from ai74_owner),
    'requestId',(select result->>'requestId' from ai74_results where kind='grandchild'),
    'managerCode','health','kind','failed','output',jsonb_build_object('errorCode','synthetic_failure'),
    'resultReference',null,'evidenceReferenceIds','[]'::jsonb,
    'correlationId','00000000-0000-4000-8000-000000007403'
  ),'failed',clock_timestamp()
)->>'resumed'),'false','replayed completion does not resume twice');
select is((select count(*)::integer from public.inter_agent_replies
  where request_id=(select (result->>'requestId')::uuid from ai74_results where kind='grandchild')),
  1,'replayed completion does not duplicate the reply');

-- A specialist can originate a direct request without a Planner hop.
insert into public.workflow_runs(
  id,user_id,workflow_definition_id,status,trigger,correlation_id,idempotency_key
)
select '00000000-0000-4000-8000-000000007415',(select id from ai74_owner),
  d.id,'running','on_demand','00000000-0000-4000-8000-000000007416','ai74-direct-travel'
from public.workflow_definitions d join public.managers m on m.id=d.manager_id
where m.code='travel' and d.code='travel-on-demand-plan';
insert into ai74_results
select 'direct',public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007417',
    '00000000-0000-4000-8000-000000007415','travel','health','health-running-block','ai74-direct')
    || jsonb_build_object('correlationId','00000000-0000-4000-8000-000000007416'),
  1,array['travel','health'],'00000000-0000-4000-8000-000000007415'
);
select ok((select routing_path=array['travel','health'] and delegation_depth=1
  from public.inter_agent_requests where id=(select (result->>'requestId')::uuid
    from ai74_results where kind='direct')), 'direct specialist origin needs no Planner hop');
insert into public.reports(user_id,run_id,report_type,title,summary,markdown)
values ((select id from ai74_owner),
  (select (result->>'destinationRunId')::uuid from ai74_results where kind='direct'),
  'synthetic','Synthetic result','Synthetic summary','Synthetic report');
update public.workflow_runs set status='succeeded'
where id=(select (result->>'destinationRunId')::uuid from ai74_results where kind='direct');
select is((select status::text from public.inter_agent_requests
  where id=(select (result->>'requestId')::uuid from ai74_results where kind='direct')),
  'completed','successful specialist result completes the request');
select ok((select q.payload #>> '{request,delegationResumeRequestId}' =
    (select result->>'requestId' from ai74_results where kind='direct')
  and w.correlation_id='00000000-0000-4000-8000-000000007416'
  from public.job_queue q join public.workflow_runs w on w.id=q.run_id
  where q.deduplication_key like 'inter-agent-resume:00000000-0000-4000-8000-000000007415:%'),
  'successful direct request resumes its correlated source');

-- A direct conversation message also owns its correlation when no run exists.
insert into public.conversations(
  id,user_id,originating_channel,originating_manager_code,current_manager_code,subject,correlation_id
) values (
  '00000000-0000-4000-8000-000000007423',(select id from ai74_owner),
  'web_chat','personal','personal','Synthetic message origin','00000000-0000-4000-8000-000000007424'
);
insert into public.conversation_messages(
  id,conversation_id,user_id,direction,sender_kind,channel,semantic_type,authority,
  body_text,body_sha256,deduplication_key,correlation_id
) values (
  '00000000-0000-4000-8000-000000007425','00000000-0000-4000-8000-000000007423',
  (select id from ai74_owner),'inbound','user','web_chat','request','verified_user',
  'Synthetic request',repeat('0',64),'ai74-message-origin','00000000-0000-4000-8000-000000007424'
);
select throws_ok($$select public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007426',null,
    'personal','travel','travel-on-demand-plan','ai74-message-wrong-correlation')
    || jsonb_build_object('sourceMessageId','00000000-0000-4000-8000-000000007425',
      'correlationId','00000000-0000-4000-8000-000000007422'),
  1,array['personal','travel'],null
)$$,'P0001','inter_agent_correlation_mismatch','message origin rejects a different correlation');
select lives_ok($$select public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007427',null,
    'personal','travel','travel-on-demand-plan','ai74-message-origin')
    || jsonb_build_object('sourceMessageId','00000000-0000-4000-8000-000000007425',
      'correlationId','00000000-0000-4000-8000-000000007424'),
  1,array['personal','travel'],null
)$$,'message origin accepts its verified correlation');
-- Deadline expiry uses the same failure and attention path.
insert into public.workflow_runs(
  id,user_id,workflow_definition_id,status,trigger,correlation_id,idempotency_key
)
select '00000000-0000-4000-8000-000000007418',(select id from ai74_owner),
  d.id,'running','on_demand','00000000-0000-4000-8000-000000007419','ai74-timeout-source'
from public.workflow_definitions d join public.managers m on m.id=d.manager_id
where m.code='personal' and d.code='personal-on-demand-plan';
insert into ai74_results
select 'timeout',public.create_inter_agent_request_run(
  pg_temp.ai74_request('00000000-0000-4000-8000-000000007420',
    '00000000-0000-4000-8000-000000007418','personal','travel','travel-on-demand-plan','ai74-timeout')
    || jsonb_build_object('correlationId','00000000-0000-4000-8000-000000007419',
      'deadlineAt',clock_timestamp()-interval '1 minute'),
  1,array['personal','travel'],'00000000-0000-4000-8000-000000007418'
);
select ok(public.expire_inter_agent_requests(200)>=1,'expired request is swept');
select ok((select r.status='failed' and w.status='failed' and w.error_code='inter_agent_deadline_expired'
  from public.inter_agent_requests r join public.workflow_runs w on w.id=r.destination_run_id
  where r.id=(select (result->>'requestId')::uuid from ai74_results where kind='timeout')),
  'timeout preserves failed request and child state');
select is((select count(*)::integer from public.attention_items
  where deduplication_key='inter-agent-request:' ||
    (select result->>'requestId' from ai74_results where kind='timeout')),
  1,'timeout creates one attention item');
select is((select status::text from public.workflow_runs
  where id='00000000-0000-4000-8000-000000007418'),'queued','timeout resumes the source');
select ok(public.expire_inter_agent_requests(200)>=0,'repeated timeout sweep succeeds');
select is((select count(*)::integer from public.attention_items
  where deduplication_key='inter-agent-request:' ||
    (select result->>'requestId' from ai74_results where kind='timeout')),
  1,'repeated timeout sweep does not duplicate attention');
select * from finish();
rollback;
