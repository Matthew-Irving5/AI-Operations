-- Only move a persisted, approved proposal. The execution service must
-- independently record its policy decision and fingerprint before claiming.
create function public.queue_approved_action(
  p_user_id uuid, p_action_id uuid, p_approval_id uuid,
  p_idempotency_key text, p_payload jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  a public.actions;
  approval public.approvals;
  prior public.execution_requests;
  manager_code text;
  source_channel public.conversation_channel;
  request_id uuid;
  payload_digest text;
begin
  select * into a from public.actions where id=p_action_id and user_id=p_user_id for update;
  if not found or a.authority is distinct from 'agent_proposal'
    or p_idempotency_key is distinct from a.idempotency_key
    or nullif(btrim(p_idempotency_key),'') is null
    or jsonb_typeof(p_payload) is distinct from 'object'
    or p_payload is distinct from a.proposed_payload then
    raise exception 'action_request_conflict';
  end if;
  select * into prior from public.execution_requests
    where user_id=p_user_id and idempotency_key=p_idempotency_key;
  if found then
    if prior.action_id=p_action_id and prior.approval_id=p_approval_id
      and prior.authority=a.authority and prior.command_type=a.action_type
      and prior.required_capability=a.required_capability and prior.typed_parameters=p_payload
      and prior.conversation_id=a.conversation_id and prior.source_message_id=a.source_message_id then
      return prior.id;
    end if;
    raise exception 'action_request_conflict';
  end if;
  select * into approval from public.approvals
    where id=p_approval_id and user_id=p_user_id and action_id=p_action_id for update;
  payload_digest := encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
  if approval.id is null or approval.decision<>'approved' or approval.decided_at is null
    or approval.decided_at>now() or approval.expires_at<=now()
    or approval.required_aal<>'aal2' or approval.payload_hash<>payload_digest
    or not a.approval_required or a.approval_state<>'approved' or a.status<>'approved'
    or exists(select 1 from public.execution_requests where user_id=p_user_id
      and (approval_id=p_approval_id or action_id=p_action_id)) then
    raise exception 'action_approval_invalid';
  end if;
  select m.code into manager_code from public.managers m
    join public.manager_capabilities c on c.manager_id=m.id and c.enabled
    join (values
      ('google_calendar_event_create','personal','calendar_write','medium'),
      ('google_calendar_event_update','personal','calendar_write','medium'),
      ('google_calendar_event_delete','personal','calendar_write','high'),
      ('google_task_create','personal','reminder_write','low'),
      ('google_task_complete','personal','reminder_write','low'),
      ('google_task_update','personal','reminder_write','medium'),
      ('google_task_delete','personal','reminder_write','high'),
      ('local_worker_manifest_mutation','digital_estate','windows_worker_mutation','critical'),
      ('review_prompt_promotion','systems','prompt_model_config','high')
    ) as rule(command,manager,capability,risk)
      on rule.manager=m.code and rule.capability=c.capability_code
    where m.id=a.manager_id and rule.command=a.action_type
      and a.required_capability=rule.capability and a.risk_class>=rule.risk::public.risk_class
      and a.required_permissions <@ c.permissions and 'execute'=any(c.permissions)
      and (rule.command='local_worker_manifest_mutation' or 'write'=any(c.permissions))
    for share of c;
  select channel into source_channel from public.conversation_messages
    where id=a.source_message_id and user_id=p_user_id and conversation_id=a.conversation_id;
  if manager_code is null or source_channel is null or source_channel='gmail'
    or (a.action_type in ('local_worker_manifest_mutation','review_prompt_promotion')
      and (source_channel<>'web_chat' or not exists (
        select 1 from public.mfa_reauthentication_events where user_id=p_user_id
          and verified_at between now()-interval '5 minutes' and now()))) then
    raise exception 'action_authority_denied';
  end if;
  insert into public.execution_requests(user_id,workflow_run_id,action_id,approval_id,
    conversation_id,source_message_id,interpreting_manager_code,authority,command_type,
    intent,typed_parameters,target_type,scope,mechanism,required_capability,
    channel,idempotency_key,correlation_id)
  values(p_user_id,a.run_id,a.id,approval.id,a.conversation_id,a.source_message_id,
    manager_code,a.authority,a.action_type,a.title,a.proposed_payload,a.action_type,
    a.id::text,case manager_code when 'personal' then 'provider_api'
      when 'digital_estate' then 'worker' else 'internal' end,
    a.required_capability,source_channel,a.idempotency_key,a.correlation_id)
  returning id into request_id;
  update public.execution_requests set status='routed' where id=request_id;
  update public.actions set status='queued',updated_at=now() where id=a.id;
  update public.execution_requests set status='queued' where id=request_id;
  insert into public.audit_events(user_id,actor_type,action_type,target_type,target_id,correlation_id,result)
    values(p_user_id,'system','canonical_action_queued','execution_request',request_id::text,a.correlation_id,'success');
  return request_id;
end;
$$;
revoke all on function public.queue_approved_action(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.queue_approved_action(uuid,uuid,uuid,text,jsonb) to service_role;

-- Recheck the approval inside the same transaction as each privileged
-- transition. An exception also rolls back any provisional receipt or claim.
create function public.require_current_action_approval()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.approvals p join public.actions a on a.id=p.action_id and a.user_id=p.user_id
    where p.id=new.approval_id and p.user_id=new.user_id and p.action_id=new.action_id
      and p.decision='approved' and p.required_aal='aal2'
      and p.decided_at<=now() and p.expires_at>now()
      and a.authority='agent_proposal' and a.approval_required and a.approval_state='approved'
      and a.proposed_payload=new.typed_parameters and a.action_type=new.command_type
      and a.required_capability=new.required_capability
      and p.payload_hash=encode(sha256(convert_to(new.typed_parameters::text,'UTF8')),'hex')
    for share of p,a;
  if not found then raise exception 'action_approval_invalid'; end if;
  return new;
end;
$$;
revoke all on function public.require_current_action_approval() from public,anon,authenticated,service_role;
create trigger require_current_action_approval before update of status on public.execution_requests
for each row when (new.status in ('running','succeeded') and old.status is distinct from new.status
  and new.authority='agent_proposal' and new.execution_mode='execute')
execute function public.require_current_action_approval();
