-- Serialize cancellation with claim. A cancelled request has no execution attempt.
create function public.cancel_queued_action(p_request_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  r public.execution_requests;
  receipt_id uuid;
begin
  if owner_id is null or not public.is_allowed_aal2() then raise exception 'aal2_verification_required'; end if;
  select * into r from public.execution_requests
    where user_id=owner_id and id=p_request_id and authority='agent_proposal' and execution_mode='execute'
    for update;
  if not found then raise exception 'action_not_cancellable'; end if;
  if r.status='cancelled' then
    select id into receipt_id from public.execution_receipts
      where user_id=owner_id and execution_request_id=r.id and kind='cancelled';
    if found then return receipt_id; end if;
  end if;
  if r.status<>'queued' or r.attempt_count<>0 or r.claim_token is not null or r.started_at is not null then
    raise exception 'action_not_cancellable';
  end if;
  -- A signed manifest may already have left the server before the device reports its result.
  if r.command_type='local_worker_manifest_mutation' and exists(
    select from public.worker_action_manifests where payload->>'execution_id'=r.id::text
  ) then raise exception 'action_not_cancellable'; end if;
  update public.actions set status='cancelled',updated_at=now()
    where user_id=owner_id and id=r.action_id and status='queued';
  if not found then raise exception 'action_not_cancellable'; end if;
  update public.execution_requests set status='cancelled',cancelled_at=now(),completed_at=now()
    where id=r.id;
  insert into public.execution_receipts(user_id,execution_request_id,action_id,idempotency_key,
    correlation_id,kind,summary,result)
  values(owner_id,r.id,r.action_id,'cancel:'||r.id,r.correlation_id,'cancelled','Cancelled before dispatch.',
    jsonb_build_object('kind','cancelled','attempt',0,'executionRequestId',r.id))
  returning id into receipt_id;
  insert into public.audit_events(user_id,actor_type,action_type,target_type,target_id,correlation_id,result)
  values(owner_id,'user','canonical_action_cancelled','execution_request',r.id::text,r.correlation_id,'success');
  return receipt_id;
end;
$$;
revoke all on function public.cancel_queued_action(uuid) from public,anon,service_role;
grant execute on function public.cancel_queued_action(uuid) to authenticated;
