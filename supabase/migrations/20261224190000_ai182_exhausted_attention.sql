create or replace function public.claim_job_queue_internal(
  p_worker_id text,
  p_limit integer,
  p_run_id uuid
)
returns setof public.job_queue
language plpgsql
security definer
set search_path = public
as $$
declare
  expired_job public.job_queue;
  expired_submission public.job_provider_submissions;
begin
  for expired_submission in
    select s.*
    from public.job_provider_submissions s
    join public.job_queue q on q.id = s.job_id
    where (p_run_id is null or q.run_id = p_run_id)
      and s.status = 'awaiting_provider'
      and s.expires_at <= clock_timestamp()
      and q.status = 'awaiting_provider'
      and q.attempt_count = s.attempt_count
    order by s.expires_at, s.submitted_at
    for update of q skip locked
    limit greatest(1, least(p_limit, 20))
  loop
    update public.job_provider_submissions
    set status = 'expired',
        completed_at = clock_timestamp(),
        error_code = 'provider_response_timeout'
    where response_id = expired_submission.response_id;

    update public.job_queue
    set status = 'dead_letter',
        completed_at = clock_timestamp()
    where id = expired_submission.job_id
    returning * into expired_job;

    update public.workflow_runs
    set status = 'failed',
        completed_at = clock_timestamp(),
        error_code = 'provider_response_timeout',
        redacted_error = 'Background provider response timed out.'
    where id = expired_job.run_id;

    insert into public.trace_events (
      user_id, correlation_id, event_type, severity, redacted_payload
    )
    select
      r.user_id,
      r.correlation_id,
      'job_dead_lettered',
      'error',
      jsonb_build_object(
        'job_id', expired_job.id,
        'attempt', expired_job.attempt_count,
        'reason', 'provider_response_timeout'
      )
    from public.workflow_runs r
    where r.id = expired_job.run_id;

    -- Do not repeat side effects after the terminal transition. Escalate once
    -- through the existing Planner inbox using only the canonical run links.
    insert into public.attention_items(
      user_id,source_manager_code,source_run_id,item_type,finding,
      recommended_communication,recommended_action,correlation_id,deduplication_key
    )
    select r.user_id,'systems',r.id,'queue_recovery_exhausted',
      case when r.error_code='provider_response_timeout'
        then 'The provider did not acknowledge completion before the deadline.'
        else 'The worker lease expired at the retry limit.' end,
      'The run failed and automatic recovery stopped.',
      'Check the run trace and reconcile any existing effects before a manual retry.',
      r.correlation_id,'queue-exhausted:' || expired_job.id::text
    from public.workflow_runs r
    where r.id=expired_job.run_id and r.user_id=expired_job.user_id
    on conflict (user_id,deduplication_key) do nothing;
  end loop;

  for expired_job in
    select q.*
    from public.job_queue q
    where (p_run_id is null or q.run_id = p_run_id)
      and q.status = 'leased'
      and q.lease_expires_at <= clock_timestamp()
      and q.attempt_count >= q.maximum_attempts
    order by q.lease_expires_at, q.created_at
    for update skip locked
    limit greatest(1, least(p_limit, 20))
  loop
    update public.job_queue
    set status = 'dead_letter',
        completed_at = clock_timestamp(),
        lease_owner = null,
        lease_expires_at = null
    where id = expired_job.id
    returning * into expired_job;

    update public.workflow_runs
    set status = 'failed',
        completed_at = clock_timestamp(),
        error_code = 'maximum_attempts_exhausted',
        redacted_error = 'Worker lease expired after maximum attempts.'
    where id = expired_job.run_id;

    insert into public.trace_events (
      user_id, correlation_id, event_type, severity, redacted_payload
    )
    select
      r.user_id,
      r.correlation_id,
      'job_dead_lettered',
      'error',
      jsonb_build_object(
        'job_id', expired_job.id,
        'attempt', expired_job.attempt_count,
        'reason', 'lease_expired_after_maximum_attempts'
      )
    from public.workflow_runs r
    where r.id = expired_job.run_id;

    -- Do not repeat side effects after the terminal transition. Escalate once
    -- through the existing Planner inbox using only the canonical run links.
    insert into public.attention_items(
      user_id,source_manager_code,source_run_id,item_type,finding,
      recommended_communication,recommended_action,correlation_id,deduplication_key
    )
    select r.user_id,'systems',r.id,'queue_recovery_exhausted',
      case when r.error_code='provider_response_timeout'
        then 'The provider did not acknowledge completion before the deadline.'
        else 'The worker lease expired at the retry limit.' end,
      'The run failed and automatic recovery stopped.',
      'Check the run trace and reconcile any existing effects before a manual retry.',
      r.correlation_id,'queue-exhausted:' || expired_job.id::text
    from public.workflow_runs r
    where r.id=expired_job.run_id and r.user_id=expired_job.user_id
    on conflict (user_id,deduplication_key) do nothing;
  end loop;

  return query
  with candidates as (
    select q.id
    from public.job_queue q
    where (
      (q.status = 'queued' and q.available_at <= clock_timestamp())
       or (
         q.status = 'leased'
         and q.lease_expires_at <= clock_timestamp()
         and q.attempt_count < q.maximum_attempts
       )
    )
      and (
        p_run_id is null
        or (q.run_id = p_run_id and q.job_type = 'workflow_execute')
      )
    order by q.priority asc, q.available_at asc, q.created_at asc
    for update skip locked
    limit greatest(1, least(p_limit, 20))
  ), leased_jobs as (
    update public.job_queue q
    set status = 'leased',
        lease_owner = p_worker_id,
        lease_expires_at = clock_timestamp() + interval '5 minutes',
        attempt_count = q.attempt_count + 1
    from candidates
    where q.id = candidates.id
    returning q.*
  ), started_runs as (
    update public.workflow_runs r
    set status = 'running',
        started_at = coalesce(r.started_at, clock_timestamp())
    from leased_jobs j
    where j.job_type = 'workflow_execute'
      and r.id = j.run_id
      and r.status = 'queued'
    returning r.id
  ), traced_jobs as (
    insert into public.trace_events (
      user_id, correlation_id, event_type, severity, redacted_payload
    )
    select
      r.user_id,
      r.correlation_id,
      'job_leased',
      'info',
      jsonb_build_object(
        'job_id', j.id,
        'worker_id', p_worker_id,
        'attempt', j.attempt_count
      )
    from leased_jobs j
    join public.workflow_runs r on r.id = j.run_id
    returning redacted_payload
  )
  select j.*
  from leased_jobs j
  left join started_runs s on s.id = j.run_id
  left join traced_jobs t on t.redacted_payload->>'job_id' = j.id::text;
end;
$$;
