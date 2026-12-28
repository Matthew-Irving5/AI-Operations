create or replace function public.load_canonical_action_execution_request(
  p_execution_request_id uuid
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare context_value jsonb;
begin
  select jsonb_build_object(
    'executionRequest', jsonb_build_object(
      'contractVersion', request.contract_version,
      'id', request.id,
      'userId', request.user_id,
      'conversationId', request.conversation_id,
      'sourceMessageId', request.source_message_id,
      'actionId', request.action_id,
      'workflowRunId', request.workflow_run_id,
      'approvalId', request.approval_id,
      'interpretingManagerCode', request.interpreting_manager_code,
      'authority', request.authority,
      'commandType', request.command_type,
      'commandVersion', request.command_version,
      'intent', request.intent,
      'typedParameters', request.typed_parameters,
      'targetType', request.target_type,
      'targetReference', request.target_reference,
      'scope', request.scope,
      'mechanism', request.mechanism,
      'requiredCapability', request.required_capability,
      'idempotencyKey', request.idempotency_key,
      'status', request.status,
      'attemptCount', request.attempt_count,
      'dependency', request.dependency,
      'resultReference', request.result_reference,
      'errorCode', request.error_code,
      'redactedError', request.redacted_error,
      'correlationId', request.correlation_id,
      'createdAt', request.created_at,
      'startedAt', request.started_at,
      'completedAt', request.completed_at,
      'cancelledAt', request.cancelled_at
    ),
    'request', jsonb_build_object(
      'id', request.id,
      'userId', request.user_id,
      'actionId', request.action_id,
      'executionMode', request.execution_mode,
      'authority', request.authority,
      'channel', request.channel,
      'managerCode', request.interpreting_manager_code,
      'actionType', request.command_type,
      'riskClass', action.risk_class,
      'approvalState', case when request.authority = 'verified_user' then 'not_required' else action.approval_state end,
      'idempotencyKey', request.idempotency_key,
      'requestFingerprint', request.request_fingerprint,
      'correlationId', request.correlation_id,
      'typedParameters', request.typed_parameters,
      'commandVersion', request.command_version,
      'targetType', request.target_type,
      'targetReference', request.target_reference,
      'scope', request.scope
    ),
    'capabilities', coalesce((
      select jsonb_agg(jsonb_build_object('capabilityCode', capability.capability_code, 'permissions', to_jsonb(capability.permissions)) order by capability.capability_code)
      from public.manager_capabilities capability
      join public.managers manager on manager.id = capability.manager_id
      where manager.code = request.interpreting_manager_code and capability.enabled
    ), '[]'::jsonb),
    'freshWebAal2', exists(
      select 1 from public.mfa_reauthentication_events event
      where event.user_id = request.user_id and event.verified_at >= now() - interval '5 minutes'
    ),
    'standingPolicyPreauthorized', request.authority = 'standing_policy'
      and action.authority = 'standing_policy'
      and action.approval_state = 'not_required'
      and action.required_capability = request.required_capability
      and request.channel = 'internal',
    'originalReceipt', case when request.execution_mode = 'reverse' then original_receipt.result else null end,
    'originalPayload', case when request.execution_mode = 'reverse' then original_request.typed_parameters else null end
  ) into context_value
  from public.execution_requests request
  left join public.actions action on action.id = request.action_id and action.user_id = request.user_id
  left join public.execution_receipts original_receipt on request.execution_mode = 'reverse'
    and original_receipt.id = nullif(request.typed_parameters->>'originalReceiptId','')::uuid
    and original_receipt.user_id = request.user_id
  left join public.execution_requests original_request on original_request.id = original_receipt.execution_request_id
    and original_request.user_id = request.user_id
  where request.id = p_execution_request_id;
  return context_value;
end $$;
