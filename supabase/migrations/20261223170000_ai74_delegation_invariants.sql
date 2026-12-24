-- The routing path records the complete ancestry. The source of this edge
-- is its penultimate manager, including for nested delegation.
alter table public.inter_agent_requests
  drop constraint inter_agent_requests_delegation_path_check;

alter table public.inter_agent_requests
  add constraint inter_agent_requests_delegation_path_check check (
    destination_run_id is null or (
      delegation_depth between 1 and 4
      and cardinality(routing_path) = delegation_depth + 1
      and routing_path[cardinality(routing_path) - 1] = source_manager_code
      and routing_path[cardinality(routing_path)] = destination_manager_code
      and array_position(routing_path, null) is null
    )
  );

-- Preserve resume metadata when the source has no prior request payload.
create or replace function public.resume_inter_agent_source_run(p_source_run_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source public.workflow_runs;
  v_base_payload jsonb;
  v_results jsonb;
  v_prior_results jsonb;
  v_latest_request_id uuid;
  v_deduplication_key text;
  v_inserted_job_id uuid;
begin
  if p_source_run_id is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_source_run_id::text, 0));
  select * into v_source
  from public.workflow_runs
  where id = p_source_run_id
  for update;
  if not found or v_source.status <> 'waiting_for_dependency' then return null; end if;
  if exists (
    select 1 from public.inter_agent_requests r
    where r.source_run_id = p_source_run_id and r.resumed_at is null
      and r.status in ('requested','accepted','running','waiting_for_dependency')
  ) then return null; end if;
  if not exists (
    select 1 from public.inter_agent_requests r
    where r.source_run_id = p_source_run_id and r.resumed_at is null
  ) then return null; end if;
  if exists (
    select 1 from public.job_queue q
    where q.run_id = p_source_run_id and q.job_type = 'workflow_execute'
      and q.status in ('queued','leased','awaiting_provider')
  ) then return null; end if;

  select q.payload into v_base_payload
  from public.job_queue q
  where q.run_id = p_source_run_id and q.job_type = 'workflow_execute'
  order by q.created_at desc, q.id desc
  limit 1;
  if v_base_payload is null then v_base_payload := '{}'::jsonb; end if;
  if jsonb_typeof(v_base_payload->'request') is distinct from 'object' then
    v_base_payload := jsonb_set(v_base_payload, '{request}', '{}'::jsonb, true);
  end if;
  v_prior_results := case
    when jsonb_typeof(v_base_payload #> '{request,delegationResults}') = 'array'
      then v_base_payload #> '{request,delegationResults}'
    else '[]'::jsonb
  end;
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'requestId', r.id,
      'destinationManagerCode', r.destination_manager_code,
      'destinationWorkflowCode', d.code,
      'status', r.status,
      'reply', coalesce(to_jsonb(reply.output), '{}'::jsonb),
      'resultReference', reply.result_reference,
      'evidenceReferenceIds', to_jsonb(coalesce(reply.evidence_reference_ids, '{}'::uuid[]))
    ) order by r.created_at, r.id), '[]'::jsonb),
    (array_agg(r.id order by r.created_at desc, r.id desc))[1]
  into v_results, v_latest_request_id
  from public.inter_agent_requests r
  join public.workflow_definitions d on d.id = r.destination_workflow_definition_id
  left join public.inter_agent_replies reply on reply.request_id = r.id
  where r.source_run_id = p_source_run_id and r.resumed_at is null
    and r.status in ('completed','rejected','failed','cancelled');
  if v_latest_request_id is null then return null; end if;
  v_deduplication_key := 'inter-agent-resume:' || p_source_run_id::text || ':' || v_latest_request_id::text;
  v_base_payload := jsonb_set(
    v_base_payload,
    '{request,delegationResults}',
    v_prior_results || v_results,
    true
  );
  v_base_payload := jsonb_set(
    v_base_payload,
    '{request,delegationResumeRequestId}',
    to_jsonb(v_latest_request_id::text),
    true
  );
  insert into public.job_queue(user_id,run_id,job_type,payload,priority,deduplication_key)
  values (v_source.user_id,p_source_run_id,'workflow_execute',v_base_payload,v_source.priority,v_deduplication_key)
  on conflict (deduplication_key) do nothing
  returning id into v_inserted_job_id;
  update public.inter_agent_requests
  set resumed_at = clock_timestamp(), updated_at = clock_timestamp()
  where source_run_id = p_source_run_id and resumed_at is null
    and status in ('completed','rejected','failed','cancelled');
  update public.workflow_runs
  set status = 'queued', completed_at = null, error_code = null, redacted_error = null
  where id = p_source_run_id and status = 'waiting_for_dependency';
  insert into public.trace_events(user_id,correlation_id,event_type,severity,redacted_payload)
  values (
    v_source.user_id,v_source.correlation_id,'inter_agent_source_resumed','info',
    jsonb_build_object('source_run_id',p_source_run_id,'request_count',jsonb_array_length(v_results),
      'queue_job_id',v_inserted_job_id,'deduplication_key',v_deduplication_key)
  );
  return p_source_run_id;
end;
$$;


-- Bind the delegated correlation to its verified source.
create or replace function public.create_inter_agent_request_run(
  p_request jsonb,
  p_delegation_depth integer,
  p_routing_path text[],
  p_cost_root_run_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request_id uuid;
  v_user_id uuid;
  v_source_run_id uuid;
  v_source_message_id uuid;
  v_source_manager_code text;
  v_destination_manager_code text;
  v_destination_workflow_code text;
  v_destination_workflow_id uuid;
  v_objective text;
  v_output_contract jsonb;
  v_evidence_ids uuid[];
  v_priority smallint;
  v_deadline_at timestamptz;
  v_correlation_id uuid;
  v_idempotency_key text;
  v_conversation_id uuid;
  v_source public.workflow_runs;
  v_existing public.inter_agent_requests;
  v_parent_path text[];
  v_expected_path text[];
  v_source_payload jsonb;
  v_cost_root_run_id uuid;
  v_child_run_id uuid;
  v_capability_count integer;
begin
  if p_request is null or jsonb_typeof(p_request) <> 'object'
    or p_request->>'contractVersion' is distinct from '1'
    or p_request->>'status' is distinct from 'requested'
    or p_delegation_depth not between 1 and 4
    or p_routing_path is null or cardinality(p_routing_path) <> p_delegation_depth + 1
    or array_position(p_routing_path, null) is not null then
    raise exception 'inter_agent_request_contract_invalid';
  end if;

  begin
    v_request_id := (p_request->>'id')::uuid;
    v_user_id := (p_request->>'userId')::uuid;
    v_source_run_id := nullif(p_request->>'sourceRunId','')::uuid;
    v_source_message_id := nullif(p_request->>'sourceMessageId','')::uuid;
    v_correlation_id := (p_request->>'correlationId')::uuid;
  exception when others then
    raise exception 'inter_agent_request_identity_invalid';
  end;
  v_source_manager_code := p_request->>'sourceManagerCode';
  v_destination_manager_code := p_request->>'destinationManagerCode';
  v_destination_workflow_code := p_request->>'destinationWorkflowCode';
  v_objective := btrim(coalesce(p_request->>'objective',''));
  v_output_contract := p_request->'requiredOutputContract';
  v_idempotency_key := p_request->>'idempotencyKey';
  if v_request_id is null or v_user_id is null or v_correlation_id is null
    or v_source_manager_code is null or v_destination_manager_code is null
    or v_source_manager_code = v_destination_manager_code
    or v_destination_workflow_code is null or length(btrim(v_destination_workflow_code)) not between 1 and 120
    or length(v_objective) not between 1 and 4000
    or jsonb_typeof(v_output_contract) is distinct from 'object'
    or v_idempotency_key is null or length(v_idempotency_key) not between 1 and 200
    or (v_source_run_id is null and v_source_message_id is null) then
    raise exception 'inter_agent_request_contract_invalid';
  end if;
  if jsonb_typeof(coalesce(p_request->'contextEvidenceIds','[]'::jsonb)) <> 'array'
    or jsonb_array_length(coalesce(p_request->'contextEvidenceIds','[]'::jsonb)) > 50 then
    raise exception 'inter_agent_request_evidence_invalid';
  end if;
  begin
    select coalesce(array_agg(value::uuid), '{}'::uuid[])
    into v_evidence_ids
    from jsonb_array_elements_text(coalesce(p_request->'contextEvidenceIds','[]'::jsonb)) as evidence(value);
    v_priority := coalesce((p_request->>'priority')::smallint, 2);
    v_deadline_at := nullif(p_request->>'deadlineAt','')::timestamptz;
  exception when others then
    raise exception 'inter_agent_request_contract_invalid';
  end;
  if v_priority not between 0 and 4 then
    raise exception 'inter_agent_request_priority_invalid';
  end if;

  select d.id into v_destination_workflow_id
  from public.workflow_definitions d
  join public.managers m on m.id = d.manager_id
  where d.code = v_destination_workflow_code
    and d.active
    and m.code = v_destination_manager_code
    and m.enabled;
  if not found then
    raise exception 'inter_agent_destination_workflow_unavailable';
  end if;

  if v_source_run_id is not null then
    select r.* into v_source
    from public.workflow_runs r
    where r.id = v_source_run_id and r.user_id = v_user_id
    for update;
    if not found then raise exception 'inter_agent_source_run_unavailable'; end if;
    if v_correlation_id is distinct from v_source.correlation_id then
      raise exception 'inter_agent_correlation_mismatch';
    end if;
    select m.code into v_source_manager_code
    from public.workflow_definitions d
    join public.managers m on m.id = d.manager_id
    where d.id = v_source.workflow_definition_id and m.enabled;
    if not found or v_source_manager_code <> p_request->>'sourceManagerCode' then
      raise exception 'inter_agent_source_manager_mismatch';
    end if;
    if v_source_message_id is not null then
      select cm.conversation_id into v_conversation_id
      from public.conversation_messages cm
      where cm.id = v_source_message_id and cm.user_id = v_user_id;
      if not found or not exists (
        select 1 from public.conversations c
        where c.id = v_conversation_id and c.user_id = v_user_id
          and c.status = 'open' and c.current_manager_code = v_source_manager_code
      ) then raise exception 'inter_agent_source_message_unavailable'; end if;
    end if;
    v_cost_root_run_id := coalesce(v_source.cost_root_run_id, v_source.id);
    if p_cost_root_run_id is distinct from v_cost_root_run_id then
      raise exception 'inter_agent_cost_root_mismatch';
    end if;
    select q.payload into v_source_payload
    from public.job_queue q
    where q.run_id = v_source.id and q.job_type = 'workflow_execute'
    order by q.created_at desc, q.id desc
    limit 1;
    v_parent_path := array[v_source_manager_code];
    if jsonb_typeof(v_source_payload #> '{request,delegationPath}') = 'array' then
      select coalesce(array_agg(value), array[v_source_manager_code])
      into v_parent_path
      from jsonb_array_elements_text(v_source_payload #> '{request,delegationPath}') as path(value);
    end if;
    if cardinality(v_parent_path) = 0
      or v_parent_path[cardinality(v_parent_path)] <> v_source_manager_code
      or cardinality(v_parent_path) > 4
      or cardinality(v_parent_path) <> cardinality(array(select distinct unnest(v_parent_path))) then
      raise exception 'inter_agent_routing_path_invalid';
    end if;
  else
    v_cost_root_run_id := null;
    if p_cost_root_run_id is not null then raise exception 'inter_agent_cost_root_mismatch'; end if;
    if v_source_message_id is null then raise exception 'inter_agent_request_origin_missing'; end if;
    select cm.conversation_id into v_conversation_id
    from public.conversation_messages cm
    where cm.id = v_source_message_id and cm.user_id = v_user_id;
    if not found then raise exception 'inter_agent_source_message_unavailable'; end if;
    if not exists(select 1 from public.conversation_messages cm
      where cm.id=v_source_message_id and cm.user_id=v_user_id and cm.correlation_id=v_correlation_id) then
      raise exception 'inter_agent_correlation_mismatch';
    end if;
    if not exists (
      select 1 from public.conversations c
      where c.id = v_conversation_id and c.user_id = v_user_id
        and c.status = 'open' and c.current_manager_code = v_source_manager_code
    ) then raise exception 'inter_agent_source_manager_mismatch'; end if;
    v_parent_path := array[v_source_manager_code];
  end if;
  v_expected_path := v_parent_path || v_destination_manager_code;
  if p_routing_path is distinct from v_expected_path
    or p_delegation_depth <> cardinality(v_expected_path) - 1
    or v_destination_manager_code = any(v_parent_path) then
    raise exception 'inter_agent_routing_path_invalid';
  end if;

  select count(*) into v_capability_count
  from public.manager_capabilities source_cap
  join public.managers source_manager on source_manager.id = source_cap.manager_id
  join public.manager_capabilities destination_cap
    on destination_cap.capability_code = 'inter_agent_requests'
  join public.managers destination_manager on destination_manager.id = destination_cap.manager_id
  where source_manager.code = v_source_manager_code and source_manager.enabled
    and source_cap.capability_code = 'inter_agent_requests' and source_cap.enabled
    and source_cap.permissions @> array['write','enqueue']::text[]
    and destination_manager.code = v_destination_manager_code and destination_manager.enabled
    and destination_cap.enabled and destination_cap.permissions @> array['read']::text[];
  if v_capability_count = 0 then raise exception 'inter_agent_capability_missing'; end if;

  select * into v_existing
  from public.inter_agent_requests
  where user_id = v_user_id and idempotency_key = v_idempotency_key
  for update;
  if found then
    if v_existing.source_run_id is distinct from v_source_run_id
      or v_existing.source_message_id is distinct from v_source_message_id
      or v_existing.source_manager_code <> v_source_manager_code
      or v_existing.destination_manager_code <> v_destination_manager_code
      or v_existing.destination_workflow_definition_id is distinct from v_destination_workflow_id
      or v_existing.objective <> v_objective
      or v_existing.required_output_contract <> v_output_contract then
      raise exception 'inter_agent_idempotency_conflict';
    end if;
    return jsonb_build_object(
      'requestId', v_existing.id,
      'destinationRunId', v_existing.destination_run_id,
      'duplicate', true
    );
  end if;

  if v_source_run_id is not null and v_source.status <> 'running' then
    raise exception 'inter_agent_source_run_not_delegatable';
  end if;
  if v_source_run_id is null and not exists (
    select 1 from public.conversations c
    where c.id = v_conversation_id and c.status = 'open'
  ) then raise exception 'inter_agent_conversation_not_open'; end if;

  insert into public.inter_agent_requests(
    id,user_id,conversation_id,source_manager_code,destination_manager_code,status,
    objective,required_output_contract,context_evidence_ids,priority,deadline_at,
    source_run_id,source_message_id,correlation_id,idempotency_key,
    destination_workflow_definition_id,delegation_depth,routing_path
  ) values (
    v_request_id,v_user_id,v_conversation_id,v_source_manager_code,v_destination_manager_code,'requested',
    v_objective,v_output_contract,v_evidence_ids,v_priority,v_deadline_at,
    v_source_run_id,v_source_message_id,v_correlation_id,v_idempotency_key,
    v_destination_workflow_id,p_delegation_depth,p_routing_path
  );

  insert into public.workflow_runs(
    user_id,workflow_definition_id,status,trigger,correlation_id,idempotency_key,priority,cost_root_run_id
  ) values (
    v_user_id,v_destination_workflow_id,'queued','inter_agent_request',v_correlation_id,
    'inter-agent-request:' || v_request_id::text,v_priority,v_cost_root_run_id
  ) returning id into v_child_run_id;

  insert into public.job_queue(user_id,run_id,job_type,payload,priority,deduplication_key)
  values (
    v_user_id,
    v_child_run_id,
    'workflow_execute',
    jsonb_build_object('request',jsonb_build_object(
      'interAgentRequestId',v_request_id,
      'sourceRunId',v_source_run_id,
      'sourceManagerCode',v_source_manager_code,
      'destinationManagerCode',v_destination_manager_code,
      'destinationWorkflowCode',v_destination_workflow_code,
      'objective',v_objective,
      'requiredOutputContract',v_output_contract,
      'contextEvidenceIds',to_jsonb(v_evidence_ids),
      'delegationDepth',p_delegation_depth,
      'delegationPath',to_jsonb(p_routing_path)
    )),
    v_priority,
    'inter-agent-request:' || v_request_id::text
  );

  update public.inter_agent_requests
  set destination_run_id = v_child_run_id,
      status = 'accepted',
      updated_at = clock_timestamp()
  where id = v_request_id;
  if v_source_run_id is not null then
    update public.workflow_runs
    set status = 'waiting_for_dependency', completed_at = null
    where id = v_source_run_id and status = 'running';
  end if;
  insert into public.trace_events(user_id,correlation_id,event_type,severity,redacted_payload)
  values (
    v_user_id,v_correlation_id,'inter_agent_request_queued','info',
    jsonb_build_object('request_id',v_request_id,'source_run_id',v_source_run_id,
      'destination_run_id',v_child_run_id,'destination_manager',v_destination_manager_code,
      'destination_workflow',v_destination_workflow_code,'delegation_depth',p_delegation_depth)
  );
  return jsonb_build_object(
    'requestId',v_request_id,
    'destinationRunId',v_child_run_id,
    'duplicate',false
  );
end;
$$;
