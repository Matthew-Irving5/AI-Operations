create or replace function public.complete_canonical_action_execution(
  p_user_id uuid,
  p_execution_request_id uuid,
  p_idempotency_key text,
  p_request_fingerprint text,
  p_claim_token uuid,
  p_receipt jsonb
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare request_row public.execution_requests; receipt_row public.execution_receipts; kind_value text; receipt_id uuid; receipt_time timestamptz; terminal_status public.execution_request_status; action_status text;
begin
  select * into request_row from public.execution_requests
    where id = p_execution_request_id and user_id = p_user_id and idempotency_key = p_idempotency_key
    for update;
  if not found or request_row.request_fingerprint is distinct from p_request_fingerprint then
    return jsonb_build_object('kind','conflict');
  end if;
  select * into receipt_row from public.execution_receipts where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then return jsonb_build_object('kind','replay','receipt',receipt_row.result); end if;
  if p_claim_token is null or request_row.status <> 'running' or request_row.claim_token is distinct from p_claim_token then
    return jsonb_build_object('kind','conflict');
  end if;
  -- A claim snapshots intent, not continuing authority. Lock the parent
  -- before inserting a receipt so the checked state survives both updates.
  if request_row.action_id is not null then
    perform 1 from public.actions a
    where a.id=request_row.action_id and a.user_id=p_user_id
      and a.authority=request_row.authority
      and a.required_capability is not distinct from request_row.required_capability
      and a.status=case when request_row.execution_mode='reverse' then 'reversible' else 'running' end
      and (not a.approval_required or a.approval_state='approved')
      and a.approval_state not in ('expired','invalidated','rejected','pending')
    for update;
    if not found then return jsonb_build_object('kind','conflict'); end if;
  elsif request_row.authority='agent_proposal' then
    return jsonb_build_object('kind','conflict');
  end if;
  kind_value := p_receipt->>'kind';
  if kind_value is null or request_row.policy_decision->>'decision' is distinct from 'allow'
     or request_row.policy_decision->>'reason' is null
     or p_receipt->>'contractVersion' is distinct from '1'
     or p_receipt->>'userId' is distinct from p_user_id::text
     or p_receipt->>'executionRequestId' is distinct from p_execution_request_id::text
     or p_receipt->>'idempotencyKey' is distinct from p_idempotency_key
     or p_receipt->>'requestFingerprint' is distinct from p_request_fingerprint
     or p_receipt->>'policyDecision' is distinct from 'allow'
     or p_receipt->>'authority' is distinct from request_row.authority
     or p_receipt->>'channel' is distinct from request_row.channel::text
     or p_receipt->>'correlationId' is distinct from request_row.correlation_id::text
     or p_receipt->>'policyReason' is distinct from request_row.policy_decision->>'reason'
     or p_receipt->>'actionId' is distinct from request_row.action_id::text
     or kind_value not in ('waiting_for_dependency','succeeded','partially_succeeded','failed','reversed')
     or (request_row.execution_mode = 'execute' and kind_value = 'reversed')
     or (request_row.execution_mode = 'reverse' and kind_value = 'succeeded')
     or p_receipt->>'attempt' is distinct from request_row.attempt_count::text
     or p_receipt->>'actionType' is distinct from request_row.command_type
     or (request_row.execution_mode = 'execute' and p_receipt->>'reversesReceiptId' is not null)
     or (request_row.execution_mode = 'reverse' and (
       p_receipt->>'kind' = 'reversed' and p_receipt->>'reversesReceiptId' is distinct from request_row.typed_parameters->>'originalReceiptId'
     ))
     or (request_row.execution_mode = 'reverse' and p_receipt->>'kind' is distinct from 'reversed'
       and p_receipt->>'reversesReceiptId' is distinct from request_row.typed_parameters->>'originalReceiptId')
     or (request_row.execution_mode = 'reverse' and not exists (
       select 1 from public.execution_receipts original
       where original.id = nullif(request_row.typed_parameters->>'originalReceiptId','')::uuid
         and original.user_id = p_user_id and original.action_id = request_row.action_id
         and original.kind in ('succeeded','partially_succeeded')
         and original.result->>'reversalToken' is not null
     )) then
    raise exception 'invalid_canonical_action_receipt';
  end if;
  receipt_id := gen_random_uuid();
  receipt_time := now();
  p_receipt := p_receipt || jsonb_build_object('id',receipt_id,'createdAt',receipt_time);
  terminal_status := case when kind_value = 'waiting_for_dependency' then 'waiting_for_dependency'::public.execution_request_status
    when kind_value in ('succeeded','partially_succeeded','reversed') then 'succeeded'::public.execution_request_status
    else 'failed'::public.execution_request_status end;
  action_status := case when kind_value = 'reversed' then 'reversed'
    when kind_value = 'waiting_for_dependency' then 'waiting_for_dependency'
    when kind_value = 'partially_succeeded' and p_receipt->>'reversalToken' is not null then 'reversible'
    when kind_value = 'succeeded' and p_receipt->>'reversalToken' is not null then 'reversible'
    when kind_value = 'partially_succeeded' then 'partially_succeeded'
    else kind_value end;
  insert into public.execution_receipts(id,execution_request_id,user_id,kind,summary,action_id,result,error_code,redacted_error,correlation_id,idempotency_key,created_at)
  values (receipt_id,p_execution_request_id,p_user_id,kind_value,p_receipt->>'summary',request_row.action_id,p_receipt,
    p_receipt->>'errorCode',p_receipt->>'redactedError',request_row.correlation_id,p_idempotency_key,receipt_time);
  update public.execution_requests set status = terminal_status,
    error_code = case when kind_value = 'failed' then p_receipt->>'errorCode' else null end,
    redacted_error = case when kind_value = 'failed' then p_receipt->>'redactedError' else null end,
    completed_at = case when terminal_status in ('succeeded','failed') then receipt_time else null end,
    claim_token = null, claimed_at = null
    where id = p_execution_request_id and user_id = p_user_id;
  if request_row.action_id is not null and request_row.execution_mode = 'execute' then
    if action_status = 'reversible' then
      update public.actions set status = case when kind_value = 'partially_succeeded' then 'partially_succeeded' else 'succeeded' end, updated_at = now()
        where id = request_row.action_id and user_id = p_user_id and status = 'running';
      update public.actions set status = 'reversible', updated_at = now()
        where id = request_row.action_id and user_id = p_user_id and status = case when kind_value = 'partially_succeeded' then 'partially_succeeded' else 'succeeded' end;
    else
      update public.actions set status = action_status, updated_at = now()
        where id = request_row.action_id and user_id = p_user_id and status = 'running';
    end if;
  elsif request_row.action_id is not null and kind_value = 'reversed' then
    update public.actions set status = 'reversed', updated_at = now()
      where id = request_row.action_id and user_id = p_user_id and status = 'reversible';
  end if;
  return jsonb_build_object('kind','persisted','receipt',p_receipt);
end $$;
