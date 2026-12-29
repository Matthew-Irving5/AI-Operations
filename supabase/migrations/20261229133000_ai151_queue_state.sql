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
      -- A timed-out request may have reached the provider. Do not restart
      -- ambiguous paid work after the maximum retry backoff plus jitter.
      and (q.job_type <> 'workflow_execute' or exists (
        select 1 from public.workflow_runs r
        where r.id=q.run_id and r.user_id=q.user_id and r.status in ('queued','running')
          and not (q.status='queued' and q.attempt_count>0
            and r.error_code is not distinct from 'provider_failed'
            and q.available_at < clock_timestamp()-interval '3630 seconds')
      ))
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

create or replace function public.cancel_queued_run(p_user_id uuid,p_run_id uuid)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare job public.job_queue;
begin
  -- Lock in the worker's order, then recheck the parent under its write lock.
  select * into job from public.job_queue
    where user_id=p_user_id and run_id=p_run_id and job_type='workflow_execute'
    order by id limit 1 for update;
  -- A queued parent may be cancelled before its first job is enqueued.
  if (not found and exists(select 1 from public.job_queue where run_id=p_run_id))
    or job.status<>'queued' or job.lease_owner is not null or job.lease_expires_at is not null
    or exists(select 1 from public.job_queue where user_id=p_user_id and run_id=p_run_id
      and job_type='workflow_execute' and id<>job.id) then return false; end if;
  update public.workflow_runs set status='cancelled',cancelled_at=now(),completed_at=now()
    where id=p_run_id and user_id=p_user_id and status='queued';
  if not found then return false; end if;
  update public.job_queue set status='cancelled',completed_at=now()
    where id=job.id;
  insert into public.trace_events(user_id,correlation_id,event_type,redacted_payload)
    select user_id,correlation_id,'run_cancelled',jsonb_build_object('run_id',p_run_id)
    from public.workflow_runs where id=p_run_id;
  return true;
end;
$$;

-- One owner-scoped snapshot for both the queue and a linked run. Never project
-- payloads, provider responses, lease identities, or raw exception strings.
create function public.owned_operations_queue(p_run_id uuid default null)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or public.is_allowed_aal2() is not true then
    raise exception 'fresh_mfa_required' using errcode='42501';
  end if;
  return query
  select jsonb_build_object(
    'id',q.id,'run_id',r.id,'job_type',q.job_type,'priority',q.priority,
    'status',q.status,'attempt_count',q.attempt_count,'maximum_attempts',q.maximum_attempts,
    'available_at',q.available_at,'lease_expires_at',q.lease_expires_at,
    'can_cancel',q.job_type='workflow_execute' and q.status='queued' and r.status='queued'
      and q.lease_owner is null and q.lease_expires_at is null
      and not exists(select 1 from public.job_queue other where other.run_id=r.id
        and other.user_id=r.user_id and other.job_type='workflow_execute' and other.id<>q.id),
    'held',q.job_type='workflow_execute' and q.status='queued' and q.attempt_count>0
      and r.error_code is not distinct from 'provider_failed' and q.available_at<now()-interval '3630 seconds',
    'workflow_runs',jsonb_build_object(
      'status',r.status,'trigger',r.trigger,'correlation_id',r.correlation_id,
      'requested_at',r.requested_at,'started_at',r.started_at,'completed_at',r.completed_at,
      'error_code',case when r.error_code ~ '^[a-z][a-z0-9_]{0,99}$' then r.error_code end,
      'workflow_definitions',jsonb_build_object('code',d.code),'manager',m.code,
      'objective',coalesce(delegation.objective,d.code),
      'parent',delegation.source_run_id,
      'conversation',coalesce(delegation.conversation_id,(select l.conversation_id from public.conversation_entity_links l
        where l.entity_type='workflow_run' and l.user_id=r.user_id and l.entity_id=r.id order by l.created_at,l.id limit 1)),
      'reports',array(select report.id from public.reports report where report.user_id=r.user_id and report.run_id=r.id order by report.id),
      'children',array(select i.destination_run_id from public.inter_agent_requests i
        where i.user_id=r.user_id and i.source_run_id=r.id and i.destination_run_id is not null order by i.created_at,i.id),
      'steps',coalesce((select jsonb_agg(jsonb_build_object('sequence',s.sequence,'code',s.step_code,'status',s.status,
        'attempts',s.attempt_count,'started',s.started_at,'completed',s.completed_at) order by s.sequence)
        from public.run_steps s where s.run_id=r.id),'[]'::jsonb),
      'calls',coalesce((select jsonb_agg(to_jsonb(t) order by t.model,t.currency,t.status) from (
        select c.model_id::text model,p.currency,c.status,count(*) attempts,
          case when count(c.actual_cost)=count(*) then sum(c.actual_cost)::text end cost
        from public.ai_calls c left join public.model_pricing p on p.id=c.model_pricing_id
        where c.user_id=r.user_id and c.run_id=r.id group by c.model_id,p.currency,c.status
      ) t),'[]'::jsonb)))
  from public.job_queue q join public.workflow_runs r on r.id=q.run_id and r.user_id=q.user_id
  join public.workflow_definitions d on d.id=r.workflow_definition_id
  left join public.managers m on m.id=d.manager_id
  left join lateral (select i.source_run_id,i.conversation_id,i.objective from public.inter_agent_requests i
    where i.user_id=r.user_id and i.destination_run_id=r.id order by i.created_at,i.id limit 1) delegation on true
  where q.user_id=auth.uid() and (p_run_id is null or r.id=p_run_id)
  order by case when q.status='dead_letter' then 0 when q.status='leased' then 1
    when q.status='queued' and q.attempt_count>0 then 2 when q.status='queued' then 3
    when q.status='awaiting_provider' or r.status='waiting_for_dependency' then 4 else 5 end,
    case when q.status in ('succeeded','cancelled') then q.completed_at end desc,
    q.priority,q.available_at,q.id limit 50;
end;
$$;
revoke all on function public.owned_operations_queue(uuid) from public,anon,service_role;
grant execute on function public.owned_operations_queue(uuid) to authenticated;
