-- Synthetic staging/local only. Never enqueue a provider request. No existing
-- run or job is updated. Replaying setup does not undo a cancellation.
begin;
insert into public.workflow_runs(id,user_id,workflow_definition_id,status,trigger,idempotency_key,correlation_id)
select '29122026-0152-4000-8000-000000000001',u.id,d.id,'queued','qa-disposable-cancellation',
  'qa-20261229-held-cancellation','29122026-0152-4000-8000-000000000003'
from public.app_users u cross join public.workflow_definitions d
where u.is_allowed and d.code='systems-daily-cost-capacity'
on conflict(id) do nothing;
insert into public.job_queue(id,user_id,run_id,job_type,available_at,deduplication_key)
select '29122026-0152-4000-8000-000000000002',user_id,id,'workflow_execute','infinity','qa-20261229-held-cancellation'
from public.workflow_runs where id='29122026-0152-4000-8000-000000000001'
  and idempotency_key='qa-20261229-held-cancellation' and status='queued'
on conflict(id) do nothing;
commit;
