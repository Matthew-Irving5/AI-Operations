begin;
select plan(9);

create temporary table restart_fixture_owner (user_id uuid not null, email text not null) on commit drop;
do $fixture$
declare target_email text; target_user_id uuid;
begin
  select (regexp_match(pg_get_constraintdef(oid), $pattern$'([^']+)'$pattern$))[1] into target_email
  from pg_constraint where conrelid = 'public.app_users'::regclass and conname = 'app_users_email_check';
  select id into target_user_id from public.app_users where lower(email) = lower(target_email);
  if target_user_id is null then
    select id into target_user_id from auth.users where lower(email) = lower(target_email) limit 1;
    if target_user_id is null then
      target_user_id := '00000000-0000-0000-0000-000000001900';
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      values ('00000000-0000-0000-0000-000000000000', target_user_id, 'authenticated', 'authenticated', target_email, crypt('synthetic-only', gen_salt('bf')), now(), '{}'::jsonb, '{}'::jsonb, now(), now());
    end if;
    insert into public.app_users (id, email, is_allowed) values (target_user_id, target_email, true)
    on conflict (id) do update set is_allowed = true;
  end if;
  insert into restart_fixture_owner values (target_user_id, target_email);
end;
$fixture$;
insert into public.workflow_runs (
  id, user_id, workflow_definition_id, status, trigger, idempotency_key
)
select '00000000-0000-4000-8000-000000001901',
  (select user_id from restart_fixture_owner), d.id, 'queued', 'test', 'stale-worker-recovery'
from public.workflow_definitions d
where d.code = 'systems-daily-cost-capacity';

insert into public.job_queue (id, user_id, run_id, job_type, deduplication_key)
select '00000000-0000-4000-8000-000000001902', user_id, id,
  'workflow_execute', 'stale-worker-recovery'
from public.workflow_runs where id = '00000000-0000-4000-8000-000000001901';

select is(
  (select id from public.claim_job_queue_for_run('worker-before-restart', '00000000-0000-4000-8000-000000001901')),
  '00000000-0000-4000-8000-000000001902'::uuid,
  'original worker claims the job'
);
update public.job_queue set lease_expires_at = clock_timestamp() - interval '1 second'
where id = '00000000-0000-4000-8000-000000001902';

select is(
  (select id from public.claim_job_queue_for_run('worker-after-restart', '00000000-0000-4000-8000-000000001901')),
  '00000000-0000-4000-8000-000000001902'::uuid,
  'replacement worker reclaims the expired job'
);
select ok(
  (select lease_owner = 'worker-after-restart' and attempt_count = 2
   from public.job_queue where id = '00000000-0000-4000-8000-000000001902'),
  'replacement owns the second attempt'
);
select throws_ok(
  $$select public.complete_job_queue('00000000-0000-4000-8000-000000001902', 'worker-before-restart', 'succeeded', null)$$,
  'P0001', 'job_lease_not_owned', 'stale worker cannot complete the replacement lease'
);
select is(
  (select status::text from public.complete_job_queue('00000000-0000-4000-8000-000000001902', 'worker-after-restart', 'succeeded', null)),
  'succeeded', 'replacement completes the job'
);
select throws_ok(
  $$select public.complete_job_queue('00000000-0000-4000-8000-000000001902', 'worker-after-restart', 'succeeded', null)$$,
  'P0001', 'job_lease_not_owned', 'duplicate completion is rejected'
);
select is(
  (select status::text from public.workflow_runs where id = '00000000-0000-4000-8000-000000001901'),
  'succeeded', 'canonical run reflects the replacement completion'
);
select is(
  (select count(*) from public.trace_events t join public.workflow_runs r on r.correlation_id = t.correlation_id
   where r.id = '00000000-0000-4000-8000-000000001901'
     and t.event_type = 'job_leased' and t.redacted_payload->>'job_id' = '00000000-0000-4000-8000-000000001902'),
  2::bigint, 'both claims are correlated to the run'
);
select is(
  (select count(*) from public.trace_events t join public.workflow_runs r on r.correlation_id = t.correlation_id
   where r.id = '00000000-0000-4000-8000-000000001901'
     and t.event_type = 'job_succeeded' and t.redacted_payload->>'job_id' = '00000000-0000-4000-8000-000000001902'),
  1::bigint, 'exactly one correlated success is recorded'
);

select * from finish();
rollback;
