create or replace function public.claim_canonical_action_execution(
  p_user_id uuid,
  p_execution_request_id uuid,
  p_idempotency_key text,
  p_request_fingerprint text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare request_row public.execution_requests; action_row public.actions; receipt_row public.execution_receipts; token uuid;
begin
  select * into request_row from public.execution_requests
    where id = p_execution_request_id and user_id = p_user_id and idempotency_key = p_idempotency_key
    for update;
  if not found or request_row.request_fingerprint is distinct from p_request_fingerprint then
    return jsonb_build_object('kind','conflict');
  end if;
  select * into receipt_row from public.execution_receipts
    where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then return jsonb_build_object('kind','replay','receipt',receipt_row.result); end if;
  if request_row.status = 'running' then return jsonb_build_object('kind','in_progress'); end if;
  if request_row.status not in ('queued','routed','waiting_for_dependency') or coalesce(request_row.policy_decision->>'decision','') <> 'allow' then
    return jsonb_build_object('kind','conflict');
  end if;
  if request_row.authority = 'agent_proposal' then
    select * into action_row from public.actions where id = request_row.action_id and user_id = p_user_id for update;
    if not found or action_row.authority <> request_row.authority or not action_row.approval_required or action_row.approval_state <> 'approved' then
      return jsonb_build_object('kind','conflict');
    end if;
  elsif request_row.action_id is not null then
    select * into action_row from public.actions where id = request_row.action_id and user_id = p_user_id for update;
    if not found or action_row.authority <> request_row.authority then
      return jsonb_build_object('kind','conflict');
    end if;
  end if;
  -- The linked action is locked above. Refuse drift before either transition.
  if request_row.action_id is not null and action_row.required_capability is distinct from request_row.required_capability then
    return jsonb_build_object('kind','conflict');
  end if;
  if request_row.channel = 'web_chat'
     and coalesce((request_row.policy_decision->>'freshWebAal2Required')::boolean, false)
     and not exists(select 1 from public.mfa_reauthentication_events where user_id = p_user_id and verified_at >= now() - interval '5 minutes') then
    return jsonb_build_object('kind','conflict');
  end if;
  if request_row.execution_mode = 'reverse' then
    if request_row.action_id is null or action_row.id is null or action_row.status <> 'reversible'
       or not exists (
         select 1 from public.execution_receipts original
         where original.id = nullif(request_row.typed_parameters->>'originalReceiptId','')::uuid
           and original.user_id = p_user_id and original.action_id = request_row.action_id
           and original.kind in ('succeeded','partially_succeeded')
           and original.result->>'reversalToken' is not null
       )
       or exists (
         select 1 from public.execution_requests other
         where other.user_id = p_user_id and other.action_id = request_row.action_id
           and other.execution_mode = 'reverse' and other.id <> request_row.id and other.status = 'running'
       ) then
      return jsonb_build_object('kind','conflict');
    end if;
  elsif request_row.action_id is not null and action_row.id is not null then
    if action_row.status in ('proposed','approved') then
      update public.actions set status='queued', updated_at=now() where id=action_row.id and user_id=p_user_id;
      update public.actions set status='running', updated_at=now() where id=action_row.id and user_id=p_user_id;
    elsif action_row.status in ('queued','waiting_for_dependency') then
      update public.actions set status='running', updated_at=now() where id=action_row.id and user_id=p_user_id;
    else
      return jsonb_build_object('kind','conflict');
    end if;
  end if;
  token := gen_random_uuid();
  update public.execution_requests set status = 'running', claim_token = token, claimed_at = now(),
    started_at = coalesce(started_at, now()), attempt_count = attempt_count + 1
    where id = p_execution_request_id and user_id = p_user_id;
  return jsonb_build_object('kind','claimed','claimToken',token,'attempt',request_row.attempt_count + 1);
end $$;
