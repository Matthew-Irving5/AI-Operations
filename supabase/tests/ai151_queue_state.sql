begin;
select no_plan();
select set_config('qa.owner',(select id::text from public.app_users where is_allowed limit 1),true);
insert into public.workflow_runs(id,user_id,workflow_definition_id,status,trigger,idempotency_key)
select gen_random_uuid(),current_setting('qa.owner')::uuid,id,'queued','test','qa151-'||x
from public.workflow_definitions cross join unnest(array['ready','retry','leased','terminal','held']) x
where code='systems-daily-cost-capacity';
insert into public.job_queue(user_id,run_id,job_type,deduplication_key)
select user_id,id,'workflow_execute',idempotency_key from public.workflow_runs where idempotency_key like 'qa151-%';
create function pg_temp.run_id(k text) returns uuid language sql as $$
select id from public.workflow_runs where idempotency_key='qa151-'||k
$$;
create function pg_temp.cancel(k text) returns boolean language sql as $$
select public.cancel_queued_run(current_setting('qa.owner')::uuid,pg_temp.run_id(k))
$$;
select ok(not public.cancel_queued_run(gen_random_uuid(),pg_temp.run_id('ready')),'Other owner denied');
select ok(pg_temp.cancel('ready'),'Queued pair cancels');
select ok(not pg_temp.cancel('ready'),'Duplicate cancellation rejected');
select is((select count(*) from public.claim_job_queue_for_run('fixture',pg_temp.run_id('ready'))),0::bigint,'Cancelled work cannot execute');
update public.job_queue set status='leased',lease_owner='worker',lease_expires_at=now()+interval '1 minute' where deduplication_key='qa151-leased';
select ok(not pg_temp.cancel('leased'),'Concurrent lease blocks cancellation even before parent status changes');
select is((select status::text from public.workflow_runs where id=pg_temp.run_id('leased')),'queued','Lost race never changes parent');
select is((select count(*) from public.claim_job_queue_for_run('fixture',pg_temp.run_id('retry'))),1::bigint,'One mock execution');
select public.complete_job_queue((select id from public.job_queue where deduplication_key='qa151-retry'),'fixture','retryable_failure','provider_failed');
select ok(j.status='queued' and r.status='running' and j.attempt_count=1 and j.lease_expires_at is null and r.error_code='provider_failed','Provider failure queues retry without resetting parent')
from public.job_queue j join public.workflow_runs r on r.id=j.run_id where j.deduplication_key='qa151-retry';
select ok(not pg_temp.cancel('retry'),'Retry is not cancellable');
update public.job_queue set available_at=now()-interval '50 days' where deduplication_key='qa151-retry';
select is((select count(*) from public.claim_job_queue_for_run('fixture',pg_temp.run_id('retry'))),0::bigint,'Stale ambiguous provider attempt is not resubmitted');
update public.workflow_runs set status='failed',completed_at=now() where id=pg_temp.run_id('terminal');
select ok(not pg_temp.cancel('terminal'),'Terminal parent cannot cancel');
select is((select count(*) from public.claim_job_queue_for_run('fixture',pg_temp.run_id('terminal'))),0::bigint,'Terminal parent cannot execute');
update public.job_queue set available_at='infinity' where deduplication_key='qa151-held';
select is((select count(*) from public.claim_job_queue_for_run('fixture',pg_temp.run_id('held'))),0::bigint,'Held demonstration cannot be claimed');
select ok(pg_temp.cancel('held'),'Held demonstration remains cancellable');
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal2')::text,true);
select is((select x->>'can_cancel' from public.owned_operations_queue() x where x->>'status'='queued' and x->>'held'='true' limit 1),'false','Held retry has no cancellation affordance');
select ok(not exists(select 1 from public.owned_operations_queue() x where x ?| array['payload','lease_owner']),'No worker payload or lease identity');
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('qa.owner'),'role','authenticated','aal','aal1')::text,true);
select throws_ok('select * from public.owned_operations_queue()','42501',null,'AAL1 denied');
reset role;
select * from finish();
rollback;
